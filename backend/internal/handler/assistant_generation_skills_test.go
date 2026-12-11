package handler

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/conversation"
	"infinite-canvas/backend/internal/skills"
)

func TestCreationGenerationPreparationAllowsValidatedSkills(t *testing.T) {
	for _, kind := range []string{"image", "video"} {
		t.Run(kind, func(t *testing.T) {
			var forwarded []map[string]any
			env := newAssistantTestEnv(t, func(env *assistantTestEnv) http.Handler {
				return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					var body map[string]any
					if r.URL.Path != "/chat" || json.NewDecoder(r.Body).Decode(&body) != nil {
						w.WriteHeader(http.StatusBadRequest)
						return
					}
					forwarded = append(forwarded, body)
					owner, err := env.service.LocalWorkspaceOwner()
					if err != nil {
						t.Error(err)
						w.WriteHeader(http.StatusInternalServerError)
						return
					}
					scope, open, err := env.service.AssistantTurnScopeForHost(owner.ID, body["turnId"].(string))
					if err != nil || !open || scope.PermissionMode != assistantturns.PermissionReadOnly || len(scope.SkillPins) != 1 {
						t.Errorf("preparation lost read-only authorization or fixed skill: %+v open=%v err=%v", scope, open, err)
					}
					w.Header().Set("Content-Type", "application/x-ndjson")
					_ = json.NewEncoder(w).Encode(map[string]any{"type": "turn_end", "turnId": body["turnId"], "reply": ""})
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
			files := map[string]string{"SKILL.md": "---\nname: canvas-design\ndescription: Design a logo\n---\nPreserve the requested brand name."}
			pin := installTestSkill(t, env, owner.ID, files)
			request := map[string]any{
				"scope":           map[string]string{"kind": "creation", "id": chat.ID},
				"clientRequestId": "context:logo", "message": "帮我设计一个 logo 王杰电竞",
				"generationPreparation": kind, "permissionMode": "full-access", "skills": []skills.Pin{pin},
				"generationPreferences": map[string]any{"requestId": "logo", "model": "channel::" + kind, "count": 1, "options": map[string]string{"size": "1:1"}},
			}
			call := func() (int, string, string) {
				t.Helper()
				body, err := json.Marshal(request)
				if err != nil {
					t.Fatal(err)
				}
				response := env.call(t, http.MethodPost, "/assistant/chat", string(body))
				return response.Code, response.Header().Get("X-vetra-Turn-Admission"), response.Body.String()
			}
			if code, admission, body := call(); code != http.StatusOK || admission != "admitted" || len(forwarded) != 1 {
				t.Fatalf("selected skill rejected before preparation: %d %s %s", code, admission, body)
			}
			capabilities, ok := forwarded[0]["creationModelCapabilities"].(map[string]any)
			if !ok {
				t.Fatalf("creation model capabilities missing: %+v", forwarded[0]["creationModelCapabilities"])
			}
			for _, mode := range []string{"image", "video"} {
				entry, ok := capabilities[mode].(map[string]any)
				if !ok {
					t.Fatalf("%s capability status missing: %+v", mode, capabilities[mode])
				}
				want := "not-selected"
				if mode == kind {
					want = "unknown"
				}
				if entry["status"] != want {
					t.Errorf("%s capability status = %v, want %s", mode, entry["status"], want)
				}
			}
			var sent []skills.Pin
			encoded, _ := json.Marshal(forwarded[0]["skills"])
			if err := json.Unmarshal(encoded, &sent); err != nil || len(sent) != 1 || sent[0].Identity() != pin.Identity() || forwarded[0]["permissionMode"] != "read-only" {
				t.Fatalf("preparation lost fixed skill or read-only mode: %+v", forwarded[0])
			}
			foreign := installTestSkill(t, env, "another-owner", files)
			changed := pin
			changed.ContentHash = strings.Repeat("b", 64)
			for name, invalid := range map[string]skills.Pin{
				"malformed": {SkillID: pin.SkillID, VersionID: pin.VersionID, ContentHash: "bad"},
				"changed":   changed, "foreign": foreign,
			} {
				request["clientRequestId"] = "context:" + name
				request["generationPreferences"].(map[string]any)["requestId"] = name
				request["skills"] = []skills.Pin{invalid}
				if code, admission, body := call(); code < 400 || admission != "rejected" || len(forwarded) != 1 {
					t.Fatalf("%s skill bypassed preparation validation: %d %s %s", name, code, admission, body)
				}
			}
			request["skills"] = []skills.Pin{pin}
			request["questionAnswer"] = map[string]string{"turnId": "previous", "questionId": "question", "text": request["message"].(string)}
			if code, admission, body := call(); code != http.StatusBadRequest || admission != "rejected" || len(forwarded) != 1 {
				t.Fatalf("question answer entered preparation: %d %s %s", code, admission, body)
			}
			delete(request, "questionAnswer")
			request["generationPreparation"] = "audio"
			if code, admission, body := call(); code != http.StatusBadRequest || admission != "rejected" || len(forwarded) != 1 {
				t.Fatalf("unsupported preparation kind reached host: %d %s %s", code, admission, body)
			}
		})
	}
}
