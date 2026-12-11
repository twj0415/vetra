package creation

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/contextcontract"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
)

func TestReceiptSeparatesAPendingRequestFromAMissingConversation(t *testing.T) {
	h, _ := directCommand(t)
	var appErr *kernel.AppError
	if _, err := h.svc.ChatGenerationReceipt(h.user, "chat", "never-submitted"); !errors.As(err, &appErr) || appErr.Status != kernel.CodeNotFound || appErr.Reason != ReasonRequestPending {
		t.Fatalf("pending request: %#v", err)
	}
	if _, err := h.svc.ChatGenerationReceipt(h.user, "no-such-chat", "never-submitted"); !errors.As(err, &appErr) || appErr.Status != kernel.CodeNotFound || appErr.Reason == ReasonRequestPending {
		t.Fatalf("missing conversation reported as pending: %#v", err)
	}
	if _, err := h.svc.ChatGenerationReceipt("intruder", "chat", "never-submitted"); !errors.As(err, &appErr) || appErr.Reason == ReasonRequestPending {
		t.Fatalf("foreign conversation reported as pending: %#v", err)
	}
}

func autoEnvelope(cmd ChatGeneration, result contextcontract.Result) contextcontract.Envelope {
	template := &contextcontract.Template{Type: cmd.Request.Type, Operation: cmd.Request.Operation, Model: cmd.Request.Model, Input: cmd.Request.Input}
	return contextcontract.Envelope{Input: contextcontract.Input{Kind: cmd.Draft.Kind, RawPrompt: cmd.Draft.Prompt,
		Preferences: contextcontract.Preferences{RequestID: cmd.ClientRequestID, Model: cmd.Draft.Model, Count: cmd.Draft.Count, Options: cmd.Draft.Options},
		Template:    template}, Result: &result}
}

func TestAutoGenerationSubmitsFromFrozenTemplateWithoutTheUI(t *testing.T) {
	h, cmd := directCommand(t)
	result := contextcontract.Result{SchemaVersion: 1, Status: "ready", RawPrompt: cmd.Draft.Prompt, Prompt: cmd.Draft.Prompt, HistoryRevision: "fixture-history", Operation: "create"}
	auto, err := h.svc.AutoGeneration(h.user, "chat", cmd.OriginTurnID, autoEnvelope(cmd, result))
	if err != nil {
		t.Fatal(err)
	}
	first, err := h.svc.GenerateChat(h.user, "chat", auto)
	if err != nil {
		t.Fatal(err)
	}
	if first.Run.Status != "submitted" || first.Run.OriginTurnID != cmd.OriginTurnID {
		t.Fatalf("auto submission: %#v", first.Run)
	}
	// The UI path with the same request ID converges on the same run.
	again, err := h.svc.GenerateChat(h.user, "chat", auto)
	if err != nil || again.Run.ID != first.Run.ID {
		t.Fatalf("repeat created another run: %v", err)
	}
}

func TestAutoGenerationAddsChosenReferencesWithTrustedMetadata(t *testing.T) {
	h, cmd := directCommand(t)
	if err := h.db.Create(&model.Resource{ID: "logo", UserID: h.user, Status: model.ResourceStatusReady, Kind: "media", MimeType: "image/png", Size: 128}).Error; err != nil {
		t.Fatal(err)
	}
	result := contextcontract.Result{SchemaVersion: 1, Status: "ready", RawPrompt: cmd.Draft.Prompt, Prompt: cmd.Draft.Prompt, HistoryRevision: "h",
		Operation: "edit", References: []contextcontract.Reference{{ResourceID: "logo", Role: "edit-target"}}}
	auto, err := h.svc.AutoGeneration(h.user, "chat", "turn", autoEnvelope(cmd, result))
	if err != nil {
		t.Fatal(err)
	}
	refs, _ := auto.Request.Input["referenceImages"].([]any)
	if len(refs) != 1 || refs[0].(map[string]any)["storageKey"] != "resource:logo" {
		t.Fatalf("references: %#v", auto.Request.Input["referenceImages"])
	}
	if !strings.Contains(auto.Draft.Prompt, "图片1：修改对象") || auto.Request.Prompt != auto.Draft.Prompt || auto.Request.Input["prompt"] != auto.Draft.Prompt {
		t.Fatalf("prompt: %q", auto.Draft.Prompt)
	}
	if auto.Draft.Intent.Operation != "edit" || len(auto.Draft.References) != 1 {
		t.Fatalf("intent: %#v", auto.Draft)
	}
	if err := h.svc.validateChatRequestReferences(h.user, auto.Draft, auto.Request.Input); err != nil {
		t.Fatalf("auto request fails the UI reference contract: %v", err)
	}
}

func TestAutoGenerationNamesReferencesLikeTheUI(t *testing.T) {
	h, cmd := directCommand(t)
	if err := h.db.Create(&model.Resource{ID: "logo", UserID: h.user, Status: model.ResourceStatusReady, Kind: "media", MimeType: "image/png", Size: 128}).Error; err != nil {
		t.Fatal(err)
	}
	result := contextcontract.Result{SchemaVersion: 1, Status: "ready", RawPrompt: cmd.Draft.Prompt, Prompt: cmd.Draft.Prompt, HistoryRevision: "h",
		Operation: "edit", References: []contextcontract.Reference{{ResourceID: "logo", Role: "edit-target"}}}
	envelope := autoEnvelope(cmd, result)
	envelope.Input.Media = []contextcontract.MediaRef{{ResourceID: "logo", AssetID: "asset-logo", Name: "logo.png"}}
	auto, err := h.svc.AutoGeneration(h.user, "chat", "turn", envelope)
	if err != nil {
		t.Fatal(err)
	}
	refs, _ := auto.Request.Input["referenceImages"].([]any)
	media, _ := refs[0].(map[string]any)
	if media["id"] != "asset-logo" || media["name"] != "logo.png" {
		t.Fatalf("media identity: %#v", media)
	}
	if err := h.svc.validateChatRequestReferences(h.user, auto.Draft, auto.Request.Input); err != nil {
		t.Fatalf("named request fails the UI reference contract: %v", err)
	}
}

func TestAutoGenerationDraftHashesLikeTheUIDraftWithoutReferences(t *testing.T) {
	h, cmd := directCommand(t)
	result := contextcontract.Result{SchemaVersion: 1, Status: "ready", RawPrompt: cmd.Draft.Prompt, Prompt: cmd.Draft.Prompt, HistoryRevision: "h", Operation: "create"}
	auto, err := h.svc.AutoGeneration(h.user, "chat", "turn", autoEnvelope(cmd, result))
	if err != nil {
		t.Fatal(err)
	}
	// The UI always sends intent.references as an array, never null.
	raw, err := json.Marshal(auto.Draft)
	if err != nil {
		t.Fatal(err)
	}
	var ui ChatDraft
	if err := json.Unmarshal([]byte(strings.Replace(string(raw), `"references":null`, `"references":[]`, 1)), &ui); err != nil {
		t.Fatal(err)
	}
	if ui.Intent == nil || ui.Intent.References == nil || Hash(ui) != Hash(auto.Draft) {
		t.Fatalf("draft hash differs from the UI's: %s", raw)
	}
}

func TestAutoGenerationRefusesMissingTemplateOrUnreadyResult(t *testing.T) {
	h, cmd := directCommand(t)
	envelope := autoEnvelope(cmd, contextcontract.Result{Status: "needs_clarification", Question: "哪张？"})
	if _, err := h.svc.AutoGeneration(h.user, "chat", "turn", envelope); err == nil {
		t.Fatal("clarification submitted")
	}
	envelope = autoEnvelope(cmd, contextcontract.Result{Status: contextcontract.StatusNotGeneration, Reply: "前面聊到主角是一只橘猫。"})
	if _, err := h.svc.AutoGeneration(h.user, "chat", "turn", envelope); err == nil {
		t.Fatal("a text reply submitted a generation")
	}
	envelope = autoEnvelope(cmd, contextcontract.Result{SchemaVersion: 1, Status: "ready", RawPrompt: cmd.Draft.Prompt, Prompt: cmd.Draft.Prompt, Operation: "create"})
	envelope.Input.Template = nil
	if _, err := h.svc.AutoGeneration(h.user, "chat", "turn", envelope); err == nil {
		t.Fatal("submitted without a template")
	}
}

func TestScrubTemplateDropsCredentials(t *testing.T) {
	template := &contextcontract.Template{Input: map[string]any{"config": map[string]any{"apiKey": "k", "secretKey": "s", "headers": []any{}, "baseUrl": "u", "channelId": "c", "size": "1:1"}}}
	contextcontract.ScrubTemplate(template)
	config := template.Input["config"].(map[string]any)
	for _, key := range []string{"apiKey", "secretKey", "headers", "baseUrl"} {
		if _, ok := config[key]; ok {
			t.Fatalf("%s kept", key)
		}
	}
	if config["channelId"] != "c" || config["size"] != "1:1" {
		t.Fatal("execution fields lost")
	}
}

func TestVideoOperationMatchesComposerRules(t *testing.T) {
	for _, tc := range []struct {
		images, videos, audios int
		stored, want           string
	}{{0, 0, 0, "", "text_to_video"}, {1, 0, 0, "", "image_to_video"}, {3, 0, 0, "", "reference_to_video"}, {0, 1, 0, "", "reference_to_video"},
		{0, 0, 1, "", "audio_to_video"}, {1, 0, 0, "reference_to_video", "reference_to_video"}, {0, 0, 0, "reference_to_video", "text_to_video"}} {
		if got := videoOperation(tc.images, tc.videos, tc.audios, tc.stored); got != tc.want {
			t.Fatalf("%+v: got %s", tc, got)
		}
	}
}
