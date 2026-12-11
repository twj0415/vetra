package handler

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/conversation"
	"infinite-canvas/backend/internal/model"
)

func TestAssistantRequestLogScopeAuthorizationAndIdempotency(t *testing.T) {
	for _, origin := range []string{"canvas", "creation"} {
		t.Run(origin, func(t *testing.T) {
			env := newAssistantTestEnv(t, nil)
			RegisterRequestLogRoutes(env.router.Group("/api"), env.service)
			owner, err := env.service.LocalWorkspaceOwner()
			if err != nil {
				t.Fatal(err)
			}
			const turnID = "aabbccddeeff7788"
			input := assistantTurnInput(nil, nil)
			canvasID := env.canvasID
			if origin == "creation" {
				chat, err := conversation.New(conversation.NewStore(env.repo)).CreateAssistant(owner.ID)
				if err != nil {
					t.Fatal(err)
				}
				input.BusinessScope = assistantturns.BusinessScope{Kind: origin, ID: chat.ID}
				canvasID = ""
			}
			if _, err := env.service.BeginAssistantTurn(owner.ID, canvasID, turnID, input); err != nil {
				t.Fatal(err)
			}
			if err := env.service.BindAssistantDurableSession(owner.ID, turnID, skillSessionOne, false); err != nil {
				t.Fatal(err)
			}
			event := app.AssistantRequestLogInput{RequestID: "11111111-2222-3333-4444-555555555555", SessionID: skillSessionOne, Phase: "start", Model: "fixture-text", APIFormat: "openai-completions", Method: "POST", Path: "/v1/chat/completions", UpstreamURL: "https://name:secret@example.com/v1/chat/completions?key=secret", StartedAt: time.Now().UTC(), RequestBody: json.RawMessage(`{"apiKey":"secret","messages":[{"content":"hello"}]}`)}
			send := func(value app.AssistantRequestLogInput, authenticated bool) int {
				t.Helper()
				body, _ := json.Marshal(value)
				headers := map[string]string{}
				if authenticated {
					headers["X-vetra-Agent-Token"] = assistantTestHostToken
				}
				return env.callWithHeaders(t, "POST", "/assistant/runtime/turns/"+turnID+"/request-log", string(body), headers).Code
			}
			if code := send(event, false); code != 403 {
				t.Fatalf("untrusted host admitted: %d", code)
			}
			foreign := event
			foreign.SessionID = skillSessionTwo
			if code := send(foreign, true); code != 403 {
				t.Fatalf("foreign session admitted: %d", code)
			}
			for range 2 {
				if code := send(event, true); code != 200 {
					t.Fatalf("start failed: %d", code)
				}
			}
			item, err := env.repo.APICallLog(event.RequestID)
			if err != nil || item == nil || item.Origin != origin || item.Capability != "text" || item.Source != "assistant-runtime" || strings.Contains(item.UpstreamURL, "secret") || strings.Contains(item.RequestBody, "secret") {
				t.Fatalf("invalid start: %+v %v", item, err)
			}
			if err := env.service.DeleteRequestLog(owner.ID, item.ID); err == nil {
				t.Fatal("running log was deleted")
			}
			event.Phase = "finish"
			event.Outcome = "succeeded"
			event.StatusCode = 200
			event.DurationMs = 123
			event.ResponseBody = json.RawMessage(`{"text":"hello","usage":{"input_tokens":8,"output_tokens":4}}`)
			for range 2 {
				if code := send(event, true); code != 200 {
					t.Fatalf("finish failed: %d", code)
				}
			}
			item, err = env.repo.APICallLog(event.RequestID)
			if err != nil || item.Status != model.ApiCallStatusSucceeded || item.InputTokens != 8 || item.OutputTokens != 4 || item.DurationMs != 123 {
				t.Fatalf("invalid finish: %+v %v", item, err)
			}
			var count int64
			env.repo.DB().Model(&model.ApiCallLog{}).Where("id = ?", event.RequestID).Count(&count)
			if count != 1 {
				t.Fatalf("duplicate start created %d rows", count)
			}
			for _, query := range []struct {
				path  string
				total float64
			}{{"?capability=text&origin=" + origin, 1}, {"?capability=image", 0}} {
				result := env.call(t, "GET", "/request-logs"+query.path, "")
				data := decodeEnvelope(t, result)
				if result.Code != 200 || data["total"] != query.total {
					t.Fatalf("filter result: %s", result.Body.String())
				}
			}
			if code := env.call(t, "GET", "/request-logs?origin=invalid", "").Code; code != 400 {
				t.Fatalf("invalid filter accepted: %d", code)
			}
			for _, failure := range []struct {
				id, body, category, detail string
				status                     int
			}{
				{"11111111-2222-3333-4444-666666666666", `{"error":{"message":"Upstream request failed"}}`, "provider_unavailable", "Upstream request failed", 502},
				{"11111111-2222-3333-4444-777777777777", `{"error":{"code":"transport_error","message":"模型连接失败"}}`, "network", "", 0},
				{"11111111-2222-3333-4444-888888888888", `{"error":{"code":"upstream_timeout","message":"等待模型响应超时"}}`, "timeout", "", 0},
			} {
				event.Phase, event.RequestID = "start", failure.id
				if code := send(event, true); code != 200 {
					t.Fatalf("failure start: %d", code)
				}
				event.Phase, event.Outcome, event.StatusCode, event.ResponseBody = "finish", "failed", failure.status, json.RawMessage(failure.body)
				if code := send(event, true); code != 200 {
					t.Fatalf("failure finish: %d", code)
				}
				stored, err := env.repo.APICallLog(event.RequestID)
				if err != nil || stored.ErrorCode != failure.category || stored.ProviderErrorMessage != failure.detail || stored.ErrorReason == "" || stored.ErrorAction == "" {
					t.Fatalf("failure details lost: %+v %v", stored, err)
				}
			}
			event.Phase = "start"
			event.RequestID = "66666666-7777-8888-9999-000000000000"
			if code := send(event, true); code != 200 {
				t.Fatalf("second request start: %d", code)
			}
			if err := env.service.FinalizeAssistantTurn(turnID); err != nil {
				t.Fatal(err)
			}
			unfinished, err := env.repo.APICallLog(event.RequestID)
			if err != nil || unfinished.Status != model.ApiCallStatus("unknown") {
				t.Fatalf("unfinished log not settled: %+v %v", unfinished, err)
			}
			event.RequestID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
			if code := send(event, true); code != 403 {
				t.Fatalf("closed turn accepted request: %d", code)
			}
		})
	}
}

func TestAssistantRequestLogActualCreationHost(t *testing.T) {
	env := newAssistantTestEnv(t, nil)
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	chat, err := conversation.New(conversation.NewStore(env.repo)).CreateAssistant(owner.ID)
	if err != nil {
		t.Fatal(err)
	}
	scope := assistantturns.BusinessScope{Kind: "creation", ID: chat.ID}
	input := assistantTurnInput(nil, nil)
	input.BusinessScope = scope
	const turnID = "aabbccddeeff8899"
	if _, err := env.service.BeginAssistantTurn(owner.ID, "", turnID, input); err != nil {
		t.Fatal(err)
	}
	backend := httptest.NewServer(env.router)
	defer backend.Close()
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	config, _ := json.Marshal(map[string]any{"backend": backend.URL + "/api", "runtimeKey": scope.RuntimeKey(owner.ID), "conversationId": chat.ID, "turnId": turnID, "hostToken": assistantTestHostToken})
	configPath := filepath.Join(t.TempDir(), "config.json")
	if err := os.WriteFile(configPath, config, 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	command := exec.CommandContext(ctx, "node", filepath.Join(root, "agent-host/test-support/creation-chat-probe.mjs"), root, configPath)
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("real host log probe: %v\n%s", err, output)
	}
	var logs []model.ApiCallLog
	if err := env.repo.DB().Where("turn_id = ?", turnID).Find(&logs).Error; err != nil || len(logs) != 1 {
		t.Fatalf("request logs: %d %v", len(logs), err)
	}
	log := logs[0]
	if log.UserID != owner.ID || log.Source != "assistant-runtime" || log.Origin != "creation" || log.Capability != "text" || log.Status != model.ApiCallStatusSucceeded || !strings.Contains(log.ResponseBody, "Creation reply complete.") {
		t.Fatalf("real host log invalid: %+v", log)
	}
}
