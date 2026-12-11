package creation

import (
	"infinite-canvas/backend/internal/model"
	"testing"
)

func chatHarness(t *testing.T) (*harness, *Detail, ChatApproval) {
	t.Helper()
	h := newHarness(t)
	sqlDB, err := h.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err = h.db.Create(&model.CreationConversation{UserID: h.user, ConversationID: "chat", Revision: 1, RuntimeKind: "durable", Document: `{"id":"chat","messages":[]}`}).Error; err != nil {
		t.Fatal(err)
	}
	detail, err := h.svc.SaveChatDraft(h.user, "", "draft-operation", ChatDraft{ConversationID: "chat", Kind: "image", Prompt: "海边散步", Count: 2, Model: "custom-image"})
	if err != nil {
		t.Fatal(err)
	}
	req := TaskRequest{Type: "canvas_image", Operation: "image", Prompt: "海边散步", Model: "custom-image", Input: map[string]any{"mode": "image", "prompt": "海边散步", "config": map[string]any{"model": "custom-image", "count": "1", "interfaceType": "openai-images", "apiKey": "test-only-secret"}}}
	return h, detail, ChatApproval{Revision: detail.Run.Revision, Count: 2, Request: req}
}
func TestChatDraftPrepareConfirmIsAtomicAndIdempotent(t *testing.T) {
	h, detail, cmd := chatHarness(t)
	if h.tasks.admitN.Load() != 0 {
		t.Fatal("draft admitted a task")
	}
	if _, err := h.svc.ConfirmChat(h.user, detail.Run.ID, cmd); err == nil {
		t.Fatal("unprepared confirmation accepted")
	}
	quote, err := h.svc.PrepareChat(h.user, detail.Run.ID, cmd)
	if err != nil {
		t.Fatal(err)
	}
	if h.tasks.admitN.Load() != 0 {
		t.Fatal("prepare admitted a task")
	}
	items, err := h.repo.CreationSubmissions(h.user, detail.Run.ID)
	if err != nil || len(items) != 2 {
		t.Fatalf("items %v %v", items, err)
	}
	for _, item := range items {
		if item.RequestJSON != "{}" {
			t.Fatal("raw credentials stored in proposal")
		}
	}
	cmd.SnapshotHash = quote["snapshotHash"].(string)
	first, err := h.svc.ConfirmChat(h.user, detail.Run.ID, cmd)
	if err != nil {
		t.Fatal(err)
	}
	second, err := h.svc.ConfirmChat(h.user, detail.Run.ID, cmd)
	if err != nil {
		t.Fatal(err)
	}
	if len(first) != 2 || len(second) != 2 || first[0].ID != second[0].ID || first[1].ID != second[1].ID || h.tasks.admitN.Load() != 2 {
		t.Fatalf("duplicate admission: %+v %+v %d", first, second, h.tasks.admitN.Load())
	}
	if _, err = h.svc.PrepareChat(h.user, detail.Run.ID, cmd); err == nil {
		t.Fatal("submitted draft prepared again")
	}
}

func TestChatDraftDefaultCountIsIntentNotAdmission(t *testing.T) {
	h, _, _ := chatHarness(t)
	draft := ChatDraft{ConversationID: "chat", Kind: "image", Prompt: "海边散步", Count: 1, UseDefaultCount: true}
	detail, err := h.svc.SaveChatDraft(h.user, "", "default-count", draft)
	if err != nil || detail == nil {
		t.Fatalf("default quantity intent: %v", err)
	}
	for _, invalid := range []ChatDraft{
		{ConversationID: "chat", Kind: "image", Prompt: "海边散步", Count: 2, UseDefaultCount: true},
		{ConversationID: "chat", Kind: "video", Prompt: "海边散步", Count: 1, UseDefaultCount: true},
	} {
		if _, err := h.svc.SaveChatDraft(h.user, "", "invalid-count", invalid); err == nil {
			t.Fatal("invalid default quantity accepted")
		}
	}
	if h.tasks.admitN.Load() != 0 {
		t.Fatal("default preferences admitted tasks")
	}
}

func TestChatDraftAcceptsGenerationContextOptions(t *testing.T) {
	h, _, _ := chatHarness(t)
	_, err := h.svc.SaveChatDraft(h.user, "", "context-options", ChatDraft{
		ConversationID: "chat",
		Kind:           "image",
		Prompt:         "一只猫",
		Count:          1,
		Model:          "custom-image",
		Options: map[string]string{
			"seedreamMode":               "standard",
			"seedreamMaxImages":          "0",
			"seedreamOutputFormat":       "png",
			"seedreamOptimize":           "true",
			"seedreamWatermark":          "false",
			"videoArkPrivateAssetUpload": "false",
		},
	})
	if err != nil {
		t.Fatalf("generation context options rejected: %v", err)
	}
}

func TestChatDraftRejectsChangedConfigForeignAndDeletedConversation(t *testing.T) {
	h, detail, cmd := chatHarness(t)
	quote, err := h.svc.PrepareChat(h.user, detail.Run.ID, cmd)
	if err != nil {
		t.Fatal(err)
	}
	cmd.SnapshotHash = quote["snapshotHash"].(string)
	config := cmd.Request.Input["config"].(map[string]any)
	config["size"] = "1024x1024"
	if _, err = h.svc.ConfirmChat(h.user, detail.Run.ID, cmd); err == nil {
		t.Fatal("changed request accepted")
	}
	delete(config, "size")
	if _, err = h.svc.ConfirmChat("foreign", detail.Run.ID, cmd); err == nil {
		t.Fatal("foreign confirmation accepted")
	}
	if err = h.db.Model(&model.CreationConversation{}).Where("conversation_id = ?", "chat").Update("deleted", true).Error; err != nil {
		t.Fatal(err)
	}
	if _, err = h.svc.ConfirmChat(h.user, detail.Run.ID, cmd); err == nil {
		t.Fatal("deleted conversation accepted")
	}
	if h.tasks.admitN.Load() != 0 {
		t.Fatal("rejected requests admitted tasks")
	}
}
func TestChatDraftBatchAdmissionRollsBackAllReceipts(t *testing.T) {
	h, detail, cmd := chatHarness(t)
	quote, err := h.svc.PrepareChat(h.user, detail.Run.ID, cmd)
	if err != nil {
		t.Fatal(err)
	}
	cmd.SnapshotHash = quote["snapshotHash"].(string)
	h.tasks.failAdmit = Conflict("capacity exhausted")
	h.tasks.failAdmitAt = 2
	if _, err = h.svc.ConfirmChat(h.user, detail.Run.ID, cmd); err == nil {
		t.Fatal("admission failure ignored")
	}
	items, err := h.repo.CreationSubmissions(h.user, detail.Run.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range items {
		if item.ApprovedAt != nil || item.TaskID != nil {
			t.Fatal("partial approval persisted")
		}
	}
	var count int64
	if err := h.db.Model(&model.Task{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("partial batch persisted: %d %v", count, err)
	}
}

func TestChatDraftCancelRevokesQuoteAndRejectsReopen(t *testing.T) {
	h, detail, cmd := chatHarness(t)
	quote, err := h.svc.PrepareChat(h.user, detail.Run.ID, cmd)
	if err != nil {
		t.Fatal(err)
	}
	cmd.SnapshotHash = quote["snapshotHash"].(string)
	if _, err := h.svc.CancelChat("other", detail.Run.ID, cmd.Revision); err == nil {
		t.Fatal("foreign cancellation accepted")
	}
	if _, err := h.svc.CancelChat(h.user, detail.Run.ID, cmd.Revision+10); err == nil {
		t.Fatal("stale revision accepted")
	}
	cancelled, err := h.svc.CancelChat(h.user, detail.Run.ID, cmd.Revision)
	if err != nil {
		t.Fatal(err)
	}
	if cancelled.Run.Status != "cancelled" || cancelled.Run.Revision != cmd.Revision+1 {
		t.Fatalf("bad cancellation: %+v", cancelled.Run)
	}
	if _, err = h.svc.CancelChat(h.user, detail.Run.ID, cmd.Revision); err != nil {
		t.Fatalf("retry must be idempotent: %v", err)
	}
	if _, err = h.svc.ConfirmChat(h.user, detail.Run.ID, cmd); err == nil {
		t.Fatal("cancelled quote admitted tasks")
	}
	cmd.Revision++
	if _, err = h.svc.PrepareChat(h.user, detail.Run.ID, cmd); err == nil {
		t.Fatal("cancelled draft prepared")
	}
	draft := ChatDraft{ID: detail.Run.ID, ConversationID: "chat", ExpectedRevision: cmd.Revision, Kind: "image", Prompt: "new prompt", Count: 1}
	if _, err = h.svc.SaveChatDraft(h.user, "", "reopen", draft); err == nil {
		t.Fatal("cancelled draft reopened")
	}
	items, err := h.repo.CreationSubmissions(h.user, detail.Run.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range items {
		if item.RevokedAt == nil || item.TaskID != nil {
			t.Fatal("cancellation left active authority")
		}
	}
	if h.tasks.admitN.Load() != 0 {
		t.Fatal("cancellation admitted task")
	}
}

func TestChatDraftCancelCannotReplaceSubmittedTask(t *testing.T) {
	h, detail, cmd := chatHarness(t)
	quote, err := h.svc.PrepareChat(h.user, detail.Run.ID, cmd)
	if err != nil {
		t.Fatal(err)
	}
	cmd.SnapshotHash = quote["snapshotHash"].(string)
	tasks, err := h.svc.ConfirmChat(h.user, detail.Run.ID, cmd)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = h.svc.CancelChat(h.user, detail.Run.ID, cmd.Revision); err == nil {
		t.Fatal("submitted draft cancelled")
	}
	again, err := h.svc.ConfirmChat(h.user, detail.Run.ID, cmd)
	if err != nil || len(again) != len(tasks) || again[0].ID != tasks[0].ID {
		t.Fatal("cancel changed existing receipt")
	}
}
