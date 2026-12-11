package handler

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestAssistantContextUsagePassesThroughHistoryAndStream(t *testing.T) {
	usage := map[string]any{"sessionId": "session", "modelId": "fixture", "usedTokens": 64000,
		"contextWindow": 128000, "outputReserveTokens": 16384, "estimated": true}
	var streamedTurn string
	env := newAssistantTestEnv(t, func(env *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/health":
				_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "busy": false, "instance": assistantInstanceProof()})
			case "/history":
				_ = json.NewEncoder(w).Encode(map[string]any{"sessionId": "session", "turns": []any{}, "contextUsage": usage})
			case "/chat":
				var request struct {
					TurnID string `json:"turnId"`
				}
				if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
					t.Error(err)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				streamedTurn = request.TurnID
				w.Header().Set("Content-Type", "application/x-ndjson")
				_ = json.NewEncoder(w).Encode(map[string]any{"type": "context_usage", "usage": usage})
				_ = json.NewEncoder(w).Encode(map[string]any{"type": "turn_end", "turnId": request.TurnID, "reply": "fixture", "contextUsage": usage})
			default:
				w.WriteHeader(http.StatusNotFound)
			}
		})
	})
	useEnvProvider(t, "chat-completion")
	recorder := env.call(t, http.MethodPost, "/assistant/chat", `{"canvasId":"`+env.canvasID+`","message":"fixture"}`)
	if recorder.Code != http.StatusOK {
		t.Fatalf("chat: %d %s", recorder.Code, recorder.Body.String())
	}
	lines := strings.Split(strings.TrimSpace(recorder.Body.String()), "\n")
	if len(lines) != 2 {
		t.Fatalf("expected usage and terminal lines, got %s", recorder.Body.String())
	}
	if assistantTerminalLine([]byte(lines[0]), streamedTurn) {
		t.Fatal("usage event must not settle a turn")
	}
	for index, line := range lines {
		var event map[string]any
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			t.Fatal(err)
		}
		key := "usage"
		if index == 1 {
			key = "contextUsage"
		}
		got, ok := event[key].(map[string]any)
		if !ok || got["usedTokens"] != float64(64000) || got["contextWindow"] != float64(128000) {
			t.Fatalf("usage lost: %s", line)
		}
	}
	history := decodeEnvelope(t, env.call(t, http.MethodGet, "/assistant/history?canvasId="+env.canvasID, ""))
	got, ok := history["contextUsage"].(map[string]any)
	if !ok || got["usedTokens"] != float64(64000) || got["estimated"] != true {
		t.Fatalf("history usage lost: %v", history)
	}
}
