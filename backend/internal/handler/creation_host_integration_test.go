package handler

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/conversation"
	"infinite-canvas/backend/internal/model"
)

func TestCreationActualHostCompletesAgainstRealGo(t *testing.T) {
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
	turnIDs := []string{"aabbccddeeff1122", "aabbccddeeff2233", "aabbccddeeff3344"}
	input := assistantTurnInput(nil, nil)
	input.BusinessScope = scope
	var picture bytes.Buffer
	if err := png.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 16, 16))); err != nil {
		t.Fatal(err)
	}
	resource, err := env.service.UploadLocalResourceFile(owner.ID, "reference.png", int64(picture.Len()), "image", 16, 16, 0, bytes.NewReader(picture.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	assetJSON, _ := json.Marshal(map[string]any{"id": "fixture-reference", "kind": "image", "title": "参考图", "coverUrl": "/api/resources/" + resource.ID + "/file", "tags": []string{}, "data": map[string]any{"storageKey": "resource:" + resource.ID, "dataUrl": "/api/resources/" + resource.ID + "/file", "width": 16, "height": 16, "bytes": picture.Len(), "mimeType": "image/png"}})
	if _, err := env.service.UpsertUserAsset(owner.ID, assetJSON); err != nil {
		t.Fatal(err)
	}
	input.AssetIDs = []string{"fixture-reference"}
	t.Setenv("CANVAS_FFMPEG_PATH", filepath.Join(t.TempDir(), "missing-ffmpeg"))
	t.Setenv("CANVAS_FFPROBE_PATH", filepath.Join(t.TempDir(), "missing-ffprobe"))
	for _, turnID := range turnIDs {
		if _, err := env.service.BeginAssistantTurn(owner.ID, "", turnID, input); err != nil {
			t.Fatal(err)
		}
	}
	backend := httptest.NewServer(env.router)
	defer backend.Close()
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	directory := t.TempDir()
	config, err := json.Marshal(map[string]any{"backend": backend.URL + "/api", "runtimeKey": scope.RuntimeKey(owner.ID), "conversationId": chat.ID, "turnId": turnIDs[0], "turnIds": turnIDs, "hostToken": assistantTestHostToken, "exerciseDrafts": true, "imageData": "data:image/png;base64," + base64.StdEncoding.EncodeToString(picture.Bytes()), "attachment": map[string]any{"kind": "image", "assetId": "fixture-reference", "resourceId": resource.ID}})
	if err != nil {
		t.Fatal(err)
	}
	configPath := filepath.Join(directory, "config.json")
	if err := os.WriteFile(configPath, config, 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	defer cancel()
	command := exec.CommandContext(ctx, "node", filepath.Join(root, "agent-host/test-support/creation-chat-probe.mjs"), root, configPath)
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("creation host/Go probe: %v\n%s", err, output)
	}
	drafts, err := env.service.CreationChatDrafts(owner.ID, chat.ID)
	if err != nil || len(drafts) != 0 {
		t.Fatalf("read-only chat created generation drafts: %d %v", len(drafts), err)
	}
	var taskCount int64
	if err := env.repo.DB().Model(&model.Task{}).Count(&taskCount).Error; err != nil || taskCount != 0 {
		t.Fatalf("draft tool admitted paid tasks: %d %v", taskCount, err)
	}
	for _, turnID := range turnIDs {
		state, err := env.service.AssistantTurnRuntimeState(owner.ID, turnID)
		if err != nil {
			t.Fatal(err)
		}
		if state.Open {
			t.Fatalf("completed creation turn remains open: %s", turnID)
		}
	}
}
