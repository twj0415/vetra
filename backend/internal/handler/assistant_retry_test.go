package handler

import (
	"encoding/json"
	"net/http"
	"testing"

	"infinite-canvas/backend/internal/conversation"
)

func TestCreationAssistantRetryValidatesSourceAndKeepsFrozenInputsPrivate(t *testing.T) {
	var forwarded []map[string]any
	rejectRetry := false
	env := newAssistantTestEnv(t, func(_ *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/health" {
				_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "busy": false, "instance": assistantInstanceProof()})
				return
			}
			if r.URL.Path != "/chat" {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			var body map[string]any
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Error(err)
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			forwarded = append(forwarded, body)
			if rejectRetry {
				w.Header().Set("X-vetra-Turn-Admission", "rejected")
				w.WriteHeader(http.StatusConflict)
				_ = json.NewEncoder(w).Encode(map[string]any{"code": 409, "reason": "retry_turn_superseded"})
				return
			}
			w.Header().Set("Content-Type", "application/x-ndjson")
			_ = json.NewEncoder(w).Encode(map[string]any{"type": "turn_end", "turnId": body["turnId"], "reply": "", "error": "failed", "errorReason": "model_unavailable"})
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
	request := map[string]any{"scope": map[string]string{"kind": "creation", "id": chat.ID}, "clientRequestId": "context:original", "message": "original prompt", "generationPreparation": "image",
		"generationPreferences": map[string]any{"requestId": "original", "model": "channel::image", "count": 2, "options": map[string]string{"size": "1:1"}}}
	call := func() (int, string, string) {
		t.Helper()
		encoded, err := json.Marshal(request)
		if err != nil {
			t.Fatal(err)
		}
		response := env.call(t, http.MethodPost, "/assistant/chat", string(encoded))
		return response.Code, response.Header().Get("X-vetra-Turn-Admission"), response.Body.String()
	}
	if code, _, body := call(); code != http.StatusOK || len(forwarded) != 1 {
		t.Fatalf("original preparation: %d %s", code, body)
	}
	preferences := forwarded[0]["generationPreferences"].(map[string]any)
	if preferences["requestId"] != "original" || preferences["model"] != "channel::image" || preferences["count"] != float64(2) {
		t.Fatalf("original preferences changed: %#v", preferences)
	}
	originalID := forwarded[0]["turnId"]
	request["clientRequestId"] = "retry"
	request["retryOfTurnId"] = originalID
	delete(request, "generationPreferences")
	privateKeys := []string{"logicalTurnId", "createdAt", "modelRef", "content", "submittedContent", "retryInput", "supplements", "supplementInputs", "supplementContents"}
	for _, key := range privateKeys {
		request[key] = "client-forged"
	}
	if code, _, body := call(); code != http.StatusOK || len(forwarded) != 2 {
		t.Fatalf("retry: %d %s", code, body)
	}
	if forwarded[1]["retryOfTurnId"] != originalID {
		t.Fatal("retry lost its original receipt")
	}
	for _, key := range privateKeys {
		if _, exists := forwarded[1][key]; exists {
			t.Fatalf("client-controlled frozen input reached host: %s", key)
		}
	}
	request["clientRequestId"] = "missing-source"
	request["retryOfTurnId"] = "missing"
	if code, admission, body := call(); code != http.StatusBadRequest || admission != "rejected" || len(forwarded) != 2 {
		t.Fatalf("missing source reached host: %d %s", code, body)
	}
	request["clientRequestId"] = "context:private"
	delete(request, "retryOfTurnId")
	request["generationPreferences"] = map[string]any{"requestId": "private", "model": "channel::image", "count": 1, "options": map[string]string{"apiKey": "not-allowed"}}
	if code, admission, body := call(); code != http.StatusBadRequest || admission != "rejected" || len(forwarded) != 2 {
		t.Fatalf("channel credential entered preference snapshot: %d %s", code, body)
	}
	delete(request, "generationPreferences")
	request["clientRequestId"] = "stale-retry"
	request["retryOfTurnId"] = originalID
	rejectRetry = true
	if code, admission, body := call(); code != http.StatusConflict || admission != "rejected" || len(forwarded) != 3 {
		t.Fatalf("host rejection lost admission proof: %d %s", code, body)
	}
}
