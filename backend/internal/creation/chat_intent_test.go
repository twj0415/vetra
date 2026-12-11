package creation

import (
	"testing"

	"infinite-canvas/backend/internal/model"
)

func chatIntentFixture(t *testing.T) (*harness, *Detail, ChatApproval) {
	t.Helper()
	h, _, _ := chatHarness(t)
	if err := h.db.Create(&model.Resource{
		ID: "logo", UserID: h.user, Status: model.ResourceStatusReady,
		Kind: "media", MimeType: "image/png", Size: 128,
	}).Error; err != nil {
		t.Fatal(err)
	}
	intent := &ChatGenerationIntent{
		Operation:  "edit",
		References: []ChatGenerationReference{{ResourceID: "logo", Role: "edit-target"}},
	}
	detail, err := h.svc.SaveChatDraft(h.user, "", "intent-draft", ChatDraft{
		ConversationID: "chat", Kind: "image", Prompt: "改成白色背景", Count: 1,
		Model: "custom-image", References: []string{"logo"}, Intent: intent,
	})
	if err != nil {
		t.Fatal(err)
	}
	request := TaskRequest{
		Type: "canvas_image", Operation: "image", Prompt: "改成白色背景", Model: "custom-image",
		Input: map[string]any{
			"mode": "image", "prompt": "改成白色背景",
			"config": map[string]any{"model": "custom-image", "count": "1", "interfaceType": "openai-images"},
			"metadata": map[string]any{
				"generationIntent": map[string]any{
					"operation":  "edit",
					"references": []any{map[string]any{"resourceId": "logo", "role": "edit-target"}},
				},
			},
			"referenceImages": []any{map[string]any{
				"id": "node-logo", "storageKey": "resource:logo", "type": "image/jpeg", "bytes": 1,
				"url": "https://client.example/should-not-be-trusted", "dataUrl": "data:image/jpeg;base64,ignored",
			}},
		},
	}
	return h, detail, ChatApproval{Revision: detail.Run.Revision, Count: 1, Request: request}
}

func TestChatGenerationIntentRehydratesTrustedResourceMetadata(t *testing.T) {
	h, detail, approval := chatIntentFixture(t)
	if _, err := h.svc.PrepareChat(h.user, detail.Run.ID, approval); err != nil {
		t.Fatal(err)
	}
	if h.tasks.prepareN.Load() != 1 {
		t.Fatalf("expected one prepared task, got %d", h.tasks.prepareN.Load())
	}
	var item model.CreationSubmission
	if err := h.db.Where("run_id = ?", detail.Run.ID).First(&item).Error; err != nil {
		t.Fatal(err)
	}
	if item.RequestJSON != "{}" {
		t.Fatalf("raw request was persisted: %s", item.RequestJSON)
	}
}

func TestChatGenerationIntentRejectsTamperedOrderAndMetadata(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(map[string]any)
	}{
		{
			name: "wrong role",
			mutate: func(input map[string]any) {
				metadata := input["metadata"].(map[string]any)
				intent := metadata["generationIntent"].(map[string]any)
				refs := intent["references"].([]any)
				refs[0].(map[string]any)["role"] = "style"
			},
		},
		{
			name: "wrong storage order",
			mutate: func(input map[string]any) {
				input["referenceImages"].([]any)[0].(map[string]any)["storageKey"] = "resource:other"
			},
		},
		{
			name: "metadata is not an object",
			mutate: func(input map[string]any) {
				input["metadata"] = "invalid"
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h, detail, approval := chatIntentFixture(t)
			tc.mutate(approval.Request.Input)
			if _, err := h.svc.PrepareChat(h.user, detail.Run.ID, approval); err == nil {
				t.Fatal("tampered generation intent was accepted")
			}
			if h.tasks.prepareN.Load() != 0 {
				t.Fatalf("invalid request reached task preparation: %d", h.tasks.prepareN.Load())
			}
		})
	}
}

func TestChatGenerationIntentRejectsUnknownIntentFields(t *testing.T) {
	h, detail, approval := chatIntentFixture(t)
	metadata := approval.Request.Input["metadata"].(map[string]any)
	metadata["generationIntent"] = map[string]any{
		"operation":  "edit",
		"references": []any{map[string]any{"resourceId": "logo", "role": "edit-target"}},
		"extra":      "trailing-field",
	}
	if _, err := h.svc.PrepareChat(h.user, detail.Run.ID, approval); err == nil {
		t.Fatal("unknown generation intent field was accepted")
	}
}
