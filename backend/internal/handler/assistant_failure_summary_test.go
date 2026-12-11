package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/conversation"
	"infinite-canvas/backend/internal/model"
)

func TestCreationTextFailureSummaryMatchesRequestLogInStreamAndHistory(t *testing.T) {
	cases := []struct {
		name, body, category string
		status               int
	}{
		{"unavailable", `{"error":{"message":"Service temporarily unavailable"}}`, "provider_unavailable", 503},
		{"moderation", `{"error":{"code":"content_policy","message":"content policy violation"}}`, "moderation_input", 200},
		{"auth", `{"error":{"message":"Invalid API Key"}}`, "auth", 401},
		{"quota", `{"error":{"code":"insufficient_quota","message":"quota exceeded"}}`, "", 429},
		{"rate limit", `{"error":{"code":"rate_limit_exceeded","message":"rate limit exceeded"}}`, "throttled", 429},
		{"invalid params", `{"error":{"code":"invalid_parameter","message":"invalid parameter"}}`, "invalid_params", 400},
		{"network", `{"error":{"type":"transport_error","code":"transport_error","message":"模型连接失败"}}`, "network", 0},
		{"unknown", `{"error":{"message":"unrecognized upstream failure"}}`, "unknown", 200},
	}
	var selected int
	var terminal map[string]any
	var requestID string
	env := newAssistantTestEnv(t, func(env *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/history" {
				_ = json.NewEncoder(w).Encode(map[string]any{"sessionId": skillSessionOne, "turns": []any{terminal}})
				return
			}
			if r.URL.Path != "/chat" {
				w.WriteHeader(404)
				return
			}
			var input struct {
				TurnID string `json:"turnId"`
			}
			if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
				t.Error(err)
				w.WriteHeader(400)
				return
			}
			owner, err := env.service.LocalWorkspaceOwner()
			if err != nil {
				t.Error(err)
				w.WriteHeader(500)
				return
			}
			if err := env.service.BindAssistantDurableSession(owner.ID, input.TurnID, skillSessionOne, false); err != nil {
				t.Error(err)
				w.WriteHeader(500)
				return
			}
			requestID = fmt.Sprintf("11111111-2222-3333-4444-%012d", selected+1)
			event := app.AssistantRequestLogInput{RequestID: requestID, SessionID: skillSessionOne, Phase: "start", Model: "fixture-text", APIFormat: "openai-completions", Method: "POST", Path: "/v1/chat/completions", UpstreamURL: "https://example.com/v1/chat/completions", StartedAt: time.Now().UTC()}
			if err := env.service.RecordAssistantRequestLog(owner.ID, input.TurnID, event); err != nil {
				t.Error(err)
				w.WriteHeader(500)
				return
			}
			event.Phase, event.Outcome, event.StatusCode, event.ResponseBody = "finish", "failed", cases[selected].status, json.RawMessage(cases[selected].body)
			if err := env.service.RecordAssistantRequestLog(owner.ID, input.TurnID, event); err != nil {
				t.Error(err)
				w.WriteHeader(500)
				return
			}
			terminal = map[string]any{"type": "turn_end", "turnId": input.TurnID, "error": "upstream failure", "errorReason": "model_error", "cancelled": false, "failureSummary": map[string]string{"reason": "host supplied", "action": "host supplied"}}
			w.Header().Set("Content-Type", "application/x-ndjson")
			_ = json.NewEncoder(w).Encode(terminal)
		})
	})
	useEnvProvider(t, "chat-completion")
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	chat, err := conversation.New(conversation.NewStore(env.repo)).CreateAssistant(owner.ID)
	if err != nil {
		t.Fatal(err)
	}
	for i, tc := range cases {
		selected = i
		t.Run(tc.name, func(t *testing.T) {
			body := mustMarshal(t, map[string]any{"scope": map[string]string{"kind": "creation", "id": chat.ID}, "clientRequestId": fmt.Sprintf("failure-%d", i), "message": "hello"})
			response := env.call(t, http.MethodPost, "/assistant/chat", string(body))
			if response.Code != 200 {
				t.Fatalf("chat failed: %d %s", response.Code, response.Body.String())
			}
			stored, err := env.repo.APICallLog(requestID)
			if err != nil {
				t.Fatal(err)
			}
			if tc.category != "" && stored.ErrorCode != tc.category {
				t.Fatalf("unexpected category: %s", stored.ErrorCode)
			}
			want := map[string]any{"reason": stored.ErrorReason, "action": stored.ErrorAction}
			if stored.ErrorCode != "" {
				want["failureCode"] = stored.ErrorCode
			}
			var streamed map[string]any
			for _, line := range strings.Split(response.Body.String(), "\n") {
				var value map[string]any
				if json.Unmarshal([]byte(line), &value) == nil && value["type"] == "turn_end" {
					streamed = value
				}
			}
			if !reflect.DeepEqual(streamed["failureSummary"], want) {
				t.Fatalf("stream summary mismatch: %#v want %#v", streamed["failureSummary"], want)
			}
			history := decodeEnvelope(t, env.call(t, http.MethodGet, "/assistant/history?scopeKind=creation&scopeId="+chat.ID, ""))
			turns, ok := history["turns"].([]any)
			if !ok || len(turns) != 1 || !reflect.DeepEqual(turns[0].(map[string]any)["failureSummary"], want) {
				t.Fatalf("history summary mismatch: %#v", history)
			}
		})
	}
}

func TestAttachAssistantFailureSummaryUsesSanitizedTextLog(t *testing.T) {
	env := newAssistantTestEnv(t, nil)
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	startedAt := time.Now().UTC()
	log := model.ApiCallLog{
		ID: "assistant-failure-summary", UserID: owner.ID, TurnID: "aabbccddeeff9988",
		Source: "assistant-runtime", Capability: "text", Status: "unknown",
		ErrorReason: "模型请求结束记录不完整", ErrorAction: "请先核对本次对话结果，再决定是否重试",
		ProviderErrorMessage: "raw upstream secret", ResponseBody: "raw response secret",
		StartedAt: startedAt, CreatedAt: startedAt,
	}
	if err := env.repo.DB().Create(&log).Error; err != nil {
		t.Fatal(err)
	}

	event := map[string]any{
		"error": "provider_error", "errorReason": "provider_error", "cancelled": false,
		"failureSummary": map[string]string{"reason": "host supplied", "action": "host supplied"},
	}
	attachAssistantFailureSummary(event, env.service, owner.ID, log.TurnID)
	summary, ok := event["failureSummary"].(*app.AssistantFailureSummary)
	if !ok {
		t.Fatalf("failure summary missing or malformed: %#v", event)
	}
	encoded := mustMarshal(t, event)
	if summary.Reason != log.ErrorReason || summary.Action != log.ErrorAction || strings.Contains(string(encoded), "secret") {
		t.Fatalf("unsafe or mismatched failure summary: %s", encoded)
	}

	for _, rejected := range []map[string]any{
		{"error": "budget_failure", "errorReason": "turn_request_budget_exhausted", "failureSummary": map[string]string{"reason": "host"}},
		{"error": "provider_error", "errorReason": "provider_error", "cancelled": true, "failureSummary": map[string]string{"reason": "host"}},
	} {
		attachAssistantFailureSummary(rejected, env.service, owner.ID, log.TurnID)
		if _, exists := rejected["failureSummary"]; exists {
			t.Fatalf("non-model failure retained a request summary: %#v", rejected)
		}
	}
}

func mustMarshal(t *testing.T, value any) []byte {
	t.Helper()
	encoded, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return encoded
}
