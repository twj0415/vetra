package handler

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/contextcontract"
	"infinite-canvas/backend/internal/conversation"
	"infinite-canvas/backend/internal/model"
)

func TestCreationActualHostPreservesPreparationWhitespace(t *testing.T) {
	for _, tc := range []struct {
		name, kind, prompt string
	}{
		{"image prompt boundary", "image", "一只毛茸茸的小狗坐在阳光洒落的草地上。"},
		{"image trailing space", "image", "其他不变 "},
		{"image surrounding whitespace", "image", " \t其他不变\r\n"},
		{"video trailing space", "video", "其他不变 "},
	} {
		t.Run(tc.name, func(t *testing.T) {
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
			const turnID = "aabbccddeeff4455"
			envelope := contextcontract.Envelope{Input: contextcontract.Input{Kind: tc.kind, RawPrompt: tc.prompt, Preferences: contextcontract.Preferences{RequestID: "whitespace-context", Model: "fixture-image", Count: 1}}}
			raw, err := json.Marshal(envelope)
			if err != nil {
				t.Fatal(err)
			}
			input := assistantTurnInput(nil, nil)
			input.BusinessScope, input.PermissionMode, input.ContextJSON = scope, "read-only", string(raw)
			if _, err := env.service.BeginAssistantTurn(owner.ID, "", turnID, input); err != nil {
				t.Fatal(err)
			}
			backend := httptest.NewServer(env.router)
			defer backend.Close()
			root, err := filepath.Abs("../../..")
			if err != nil {
				t.Fatal(err)
			}
			config, err := json.Marshal(map[string]any{"backend": backend.URL + "/api", "runtimeKey": scope.RuntimeKey(owner.ID), "conversationId": chat.ID, "turnId": turnID, "hostToken": assistantTestHostToken, "preparationPrompt": tc.prompt, "preparationKind": tc.kind})
			if err != nil {
				t.Fatal(err)
			}
			configPath := filepath.Join(t.TempDir(), "config.json")
			if err := os.WriteFile(configPath, config, 0600); err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			command := exec.CommandContext(ctx, "node", filepath.Join(root, "agent-host/test-support/creation-chat-probe.mjs"), root, configPath)
			if output, err := command.CombinedOutput(); err != nil {
				t.Fatalf("whitespace host/Go probe: %v\n%s", err, output)
			}
			state, err := env.service.AssistantTurnRuntimeState(owner.ID, turnID)
			if err != nil {
				t.Fatal(err)
			}
			stored, err := env.service.AssistantGenerationContext(owner.ID, turnID)
			if err != nil {
				t.Fatal(err)
			}
			if state.Open || stored == nil || stored.Result == nil || stored.Result.RawPrompt != tc.prompt {
				t.Fatalf("preparation did not settle verbatim: open=%v context=%+v", state.Open, stored)
			}
			var tasks int64
			if err := env.repo.DB().Model(&model.Task{}).Count(&tasks).Error; err != nil || tasks != 0 {
				t.Fatalf("preparation created paid tasks: %d %v", tasks, err)
			}
		})
	}
}
