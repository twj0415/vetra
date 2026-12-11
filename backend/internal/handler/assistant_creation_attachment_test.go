package handler

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"infinite-canvas/backend/internal/conversation"
	"net/http"
	"testing"
)

func TestCreationAssistantReusesOwnedImageAndRejectsUnlinkedResource(t *testing.T) {
	var forwarded []map[string]any
	env := newAssistantTestEnv(t, func(_ *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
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
			w.Header().Set("Content-Type", "application/x-ndjson")
			_ = json.NewEncoder(w).Encode(map[string]any{"type": "turn_end", "turnId": body["turnId"], "reply": "已收到参考图片"})
		})
	})
	useEnvProvider(t, "chat-completion")
	assetsAPI := env.router.Group("/api")
	assetsAPI.Use(RuntimeDependenciesMiddleware(defaultRuntimeDependencies(env.service)))
	RegisterUserDataRoutes(assetsAPI, env.service)
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	chat, err := conversation.New(conversation.NewStore(env.repo)).CreateAssistant(owner.ID)
	if err != nil {
		t.Fatal(err)
	}
	var data bytes.Buffer
	if err := png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 16, 16))); err != nil {
		t.Fatal(err)
	}
	resource, err := env.service.UploadLocalResourceFile(owner.ID, "reference.png", int64(data.Len()), "image", 16, 16, 0, bytes.NewReader(data.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	assetID := "inspiration-" + resource.ID
	asset, _ := json.Marshal(map[string]any{"asset": map[string]any{"id": assetID, "kind": "image", "title": "灵感图片", "tags": []string{}, "coverUrl": "/api/resources/" + resource.ID + "/file", "data": map[string]any{"storageKey": "resource:" + resource.ID, "dataUrl": "/api/resources/" + resource.ID + "/file", "width": 16, "height": 16, "bytes": data.Len(), "mimeType": "image/png"}}})
	if response := env.call(t, http.MethodPut, "/assets/"+assetID, string(asset)); response.Code != http.StatusOK {
		t.Fatalf("register inspiration asset: %d %s", response.Code, response.Body.String())
	}
	if response := env.call(t, http.MethodGet, "/assets/"+assetID, ""); response.Code != http.StatusOK {
		t.Fatalf("read inspiration asset: %d %s", response.Code, response.Body.String())
	}
	for _, item := range []struct {
		name, resourceID, kind, assetID string
		status                          int
		reason                          string
	}{
		{"owned image", resource.ID, "image", assetID, 200, ""},
		{"resource without asset", resource.ID, "image", "", 400, "invalid_media_target"},
		{"unlinked resource", "unlinked-resource", "image", assetID, 403, "media_not_referenced"},
		{"wrong media kind", resource.ID, "video", assetID, 400, "invalid_argument"},
		{"resource not ready", resource.ID, "image", assetID, 412, "resource_not_ready"},
		{"resource missing", resource.ID, "image", assetID, 412, "resource_missing"},
	} {
		t.Run(item.name, func(t *testing.T) {
			if item.reason == "resource_not_ready" {
				if err := env.repo.DB().Exec("UPDATE resources SET status = ? WHERE id = ?", "pending", resource.ID).Error; err != nil {
					t.Fatal(err)
				}
			}
			if item.reason == "resource_missing" {
				if err := env.repo.DB().Exec("DELETE FROM resources WHERE id = ?", resource.ID).Error; err != nil {
					t.Fatal(err)
				}
			}
			requestID := "reference-" + item.kind + "-" + item.resourceID
			body, _ := json.Marshal(map[string]any{"scope": map[string]string{"kind": "creation", "id": chat.ID}, "clientRequestId": "context:" + requestID, "permissionMode": "read-only", "generationPreparation": "image", "generationPreferences": map[string]any{"requestId": requestID, "model": "fixture::image", "count": 1, "options": map[string]string{}}, "message": "参考灵感图片生成新图片", "attachments": []any{map[string]any{"resourceId": item.resourceID, "assetId": item.assetID, "kind": item.kind, "name": "灵感图片", "purpose": "style"}}})
			response := env.call(t, http.MethodPost, "/assistant/chat", string(body))
			if response.Code != item.status {
				t.Fatalf("response: %d %s", response.Code, response.Body.String())
			}
			if item.status == 200 {
				if response.Header().Get("X-vetra-Turn-Admission") != "admitted" {
					t.Fatal("owned reference was not admitted")
				}
				if len(forwarded) != 1 {
					t.Fatal("owned reference did not reach host exactly once")
				}
				refs := forwarded[0]["references"].([]any)
				if len(refs) != 1 || refs[0].(map[string]any)["id"] != assetID {
					t.Fatal("verified reference was lost")
				}
				if forwarded[0]["generationPreparation"] != "image" || forwarded[0]["permissionMode"] != "read-only" {
					t.Fatal("generation preparation contract was lost")
				}
			} else {
				var failure struct {
					Reason string `json:"reason"`
				}
				if err := json.Unmarshal(response.Body.Bytes(), &failure); err != nil {
					t.Fatal(err)
				}
				if failure.Reason != item.reason || response.Header().Get("X-vetra-Turn-Admission") != "rejected" {
					t.Fatalf("lost rejection reason: %s", response.Body.String())
				}
				if len(forwarded) != 1 {
					t.Fatal("rejected reference reached host")
				}
			}
		})
	}
}
