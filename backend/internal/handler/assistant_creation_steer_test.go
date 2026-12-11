package handler

import (
	"encoding/json"
	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/conversation"
	"net/http"
	"strings"
	"testing"
)

func TestCreationSteerChecksOwnedTurnAndForwardsTrustedRuntime(t *testing.T) {
	var activeTurn, key string
	hits := 0
	env := newAssistantTestEnv(t, func(env *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/active":
				if r.URL.Query().Get("runtimeKey") != key || r.URL.Query().Get("canvasId") != "" {
					t.Error("incorrect active scope")
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"sessionId": "s1", "turnId": activeTurn, "busy": true})
			case "/steer":
				hits++
				var body map[string]any
				_ = json.NewDecoder(r.Body).Decode(&body)
				if body["runtimeKey"] != key || body["requestId"] != "supplement-1" {
					t.Errorf("bad envelope: %v", body)
				}
				w.WriteHeader(http.StatusAccepted)
				_, _ = w.Write([]byte("{\"accepted\":true}"))
			default:
				w.WriteHeader(http.StatusNotFound)
			}
		})
	})
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	chats := conversation.New(conversation.NewStore(env.repo))
	chat, err := chats.CreateAssistant(owner.ID)
	if err != nil {
		t.Fatal(err)
	}
	scope := assistantturns.BusinessScope{Kind: "creation", ID: chat.ID}
	key = scope.RuntimeKey(owner.ID)
	activeTurn = "ca1122"
	if _, err := env.service.BeginAssistantTurn(owner.ID, "", activeTurn, app.AssistantTurnInput{BusinessScope: scope}); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(map[string]any{"scope": scope, "sessionId": "s1", "message": "改成竖屏", "requestId": "supplement-1"})
	body := string(raw)
	accepted := env.call(t, http.MethodPost, "/assistant/steer", body)
	if accepted.Code != 200 || hits != 1 {
		t.Fatalf("supplement: %d %s", accepted.Code, accepted.Body.String())
	}
	foreign, err := chats.CreateAssistant(owner.ID)
	if err != nil {
		t.Fatal(err)
	}
	key = assistantturns.BusinessScope{Kind: "creation", ID: foreign.ID}.RuntimeKey(owner.ID)
	rejected := env.call(t, http.MethodPost, "/assistant/steer", strings.Replace(body, chat.ID, foreign.ID, 1))
	if rejected.Code < 400 || hits != 1 {
		t.Fatal("another creation scope extended active turn")
	}
	key = scope.RuntimeKey(owner.ID)
	rejected = env.call(t, http.MethodPost, "/assistant/steer", strings.Replace(body, "supplement-1", "", 1))
	if rejected.Code < 400 || hits != 1 {
		t.Fatal("missing idempotency identity reached host")
	}
}
