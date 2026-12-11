package app

import (
	"fmt"
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
)

func TestCreationConversationContextFiltersUnusableOutputs(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	if err := db.Create(&model.CreationConversation{UserID: "user", ConversationID: "chat", RuntimeKind: "durable", RuntimeSessionID: "session", Document: "{}"}).Error; err != nil {
		t.Fatal(err)
	}
	for _, scenario := range []struct {
		name, user, chat                     string
		revoked, undone, failed, unavailable bool
	}{
		{name: "valid", user: "user", chat: "chat"},
		{name: "other-chat", user: "user", chat: "other"},
		{name: "other-user", user: "other", chat: "chat"},
		{name: "revoked", user: "user", chat: "chat", revoked: true},
		{name: "undone", user: "user", chat: "chat", undone: true},
		{name: "failed", user: "user", chat: "chat", failed: true},
		{name: "unavailable", user: "user", chat: "chat", unavailable: true},
	} {
		taskID, submissionID := "task-"+scenario.name, "submission-"+scenario.name
		run := model.CreationRun{ID: "run-" + scenario.name, UserID: scenario.user, ClientKey: scenario.name, ConversationID: scenario.chat, OriginTurnID: "turn-" + scenario.name}
		submission := model.CreationSubmission{ID: submissionID, UserID: scenario.user, RunID: run.ID, ItemKey: scenario.name, TaskID: &taskID}
		if scenario.revoked {
			now := time.Now()
			submission.RevokedAt = &now
		}
		status := model.TaskStatusSucceeded
		if scenario.failed {
			status = model.TaskStatusFailed
		}
		resource := model.Resource{ID: "output-" + scenario.name, UserID: scenario.user, Status: model.ResourceStatusReady, Kind: "media", MimeType: "image/png", Size: 123}
		if scenario.unavailable {
			resource.Status = "pending"
		}
		task := model.Task{ID: taskID, UserID: scenario.user, Type: "canvas_image", Status: status, CreationSubmissionID: &submissionID, ResultJSON: fmt.Sprintf(`{"images":[{"storageKey":"resource:%s","url":"/api/resources/%s/file"}]}`, resource.ID, resource.ID)}
		for _, row := range []any{&run, &submission, &resource, &task} {
			if err := db.Create(row).Error; err != nil {
				t.Fatal(err)
			}
		}
		if scenario.undone {
			if err := db.Create(&model.AssistantTurn{TurnID: run.OriginTurnID, UserID: scenario.user, ScopeKind: "creation", ScopeID: scenario.chat, Undone: true}).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	outputs, err := s.CreationChatContextOutputs("user", "chat")
	if err != nil {
		t.Fatal(err)
	}
	if len(outputs) != 1 || outputs[0].ResourceID != "output-valid" || outputs[0].Bytes != 123 {
		t.Fatalf("unexpected usable outputs: %#v", outputs)
	}
	resolver := s.BindDomain(nil).(operations.ConversationMediaResolver)
	if err := resolver.ValidateConversationMediaReference("user", "chat", "output-valid"); err != nil {
		t.Fatalf("valid generated history rejected: %v", err)
	}
	for _, name := range []string{"other-chat", "other-user", "revoked", "undone", "failed", "unavailable", "missing"} {
		if err := resolver.ValidateConversationMediaReference("user", "chat", "output-"+name); operations.AsError(err).Reason != "media_not_referenced" {
			t.Fatalf("invalid output %q accepted or incorrectly classified: %v", name, err)
		}
	}
	if err := resolver.ValidateConversationMediaReference("other", "chat", "output-valid"); err == nil {
		t.Fatal("foreign user read generated history")
	}
	if _, err := s.CreationChatContextOutputs("other", "chat"); err == nil {
		t.Fatal("foreign conversation accepted")
	}
	if err := db.Model(&model.CreationConversation{}).Where("user_id = ? AND conversation_id = ?", "user", "chat").Update("deleted", true).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreationChatContextOutputs("user", "chat"); err == nil {
		t.Fatal("deleted conversation accepted")
	}
	if err := resolver.ValidateConversationMediaReference("user", "chat", "output-valid"); err == nil {
		t.Fatal("deleted conversation authorized generated history")
	}
}

// "改第二张" must resolve against the page: runs by creation time, a run's
// slots by item key, never by insertion order or random IDs. Generations with
// no usable work are reported so preparation cannot take the no-model path.
func TestCreationConversationContextLabelsPageOrderAndCountsUndelivered(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	if err := db.Create(&model.CreationConversation{UserID: "user", ConversationID: "chat", RuntimeKind: "durable", RuntimeSessionID: "session", Document: "{}"}).Error; err != nil {
		t.Fatal(err)
	}
	base := time.Date(2026, 11, 5, 10, 0, 0, 0, time.Local)
	add := func(runID string, runAt time.Time, slot string, insertedAt time.Time, status model.TaskStatus, withOutput bool) {
		t.Helper()
		var run model.CreationRun
		if err := db.Where("id = ?", runID).First(&run).Error; err != nil {
			run = model.CreationRun{ID: runID, UserID: "user", ClientKey: runID, ConversationID: "chat", OriginTurnID: "turn-" + runID, Status: "submitted", CreatedAt: runAt}
			if err := db.Create(&run).Error; err != nil {
				t.Fatal(err)
			}
		}
		// Submission and task IDs sort opposite to the item keys on purpose.
		suffix := map[string]string{"00": "z", "01": "y", "02": "x", "03": "w"}[slot]
		taskID, submissionID, resourceID := "task-"+runID+"-"+suffix, "submission-"+runID+"-"+suffix, "output-"+runID+"-"+slot
		result := ""
		if withOutput {
			result = fmt.Sprintf(`{"images":[{"storageKey":"resource:%s","url":"/api/resources/%s/file"}]}`, resourceID, resourceID)
			if err := db.Create(&model.Resource{ID: resourceID, UserID: "user", Status: model.ResourceStatusReady, Kind: "media", MimeType: "image/png", Size: 1}).Error; err != nil {
				t.Fatal(err)
			}
		}
		submission := model.CreationSubmission{ID: submissionID, UserID: "user", RunID: runID, ItemKey: "chat:1:hash:" + slot, TaskID: &taskID, CreatedAt: insertedAt}
		task := model.Task{ID: taskID, UserID: "user", Type: "canvas_image", Status: status, CreationSubmissionID: &submissionID, ResultJSON: result}
		for _, row := range []any{&submission, &task} {
			if err := db.Create(row).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	add("older", base, "00", base, model.TaskStatusSucceeded, true)
	// A four-image batch whose slots were inserted out of key order.
	for i, slot := range []string{"02", "00", "03", "01"} {
		add("batch", base.Add(time.Minute), slot, base.Add(time.Minute+time.Duration(i)*time.Second), model.TaskStatusSucceeded, true)
	}
	add("running", base.Add(2*time.Minute), "00", base.Add(2*time.Minute), model.TaskStatusRunning, false)
	add("failed", base.Add(3*time.Minute), "00", base.Add(3*time.Minute), model.TaskStatusFailed, false)

	context, err := s.CreationChatGenerationContext("user", "chat")
	if err != nil {
		t.Fatal(err)
	}
	type label struct {
		resource                    string
		generation, position, total int
	}
	got := []label{}
	for _, output := range context.Outputs {
		got = append(got, label{output.ResourceID, output.Generation, output.Position, output.Total})
	}
	want := []label{
		{"output-older-00", 2, 1, 1},
		{"output-batch-00", 1, 1, 4}, {"output-batch-01", 1, 2, 4}, {"output-batch-02", 1, 3, 4}, {"output-batch-03", 1, 4, 4},
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("labels follow the page order:\n got %v\nwant %v", got, want)
	}
	for _, output := range context.Outputs {
		if output.Item != 0 {
			t.Fatalf("a single-work slot carries no item number: %#v", output)
		}
	}
	if context.Undelivered != (CreationChatUndelivered{InProgress: 1, Unavailable: 1}) {
		t.Fatalf("undelivered generations = %#v", context.Undelivered)
	}
	plain, err := s.CreationChatContextOutputs("user", "chat")
	if err != nil || len(plain) != len(context.Outputs) || plain[1].ResourceID != "output-batch-00" {
		t.Fatalf("plain outputs keep the same works and order: %#v %v", plain, err)
	}
}

func TestCanonicalAssistantAttachmentsUseOwnedStoredMetadata(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	if err := db.Create(&model.Resource{ID: "logo", UserID: "user", Status: model.ResourceStatusReady, Kind: "media", MimeType: "image/png", Size: 321, Width: 1200, Height: 800}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.Asset{ID: "logo-asset", UserID: "user", Kind: "image", PayloadJSON: `{"data":{"storageKey":"resource:logo"}}`}).Error; err != nil {
		t.Fatal(err)
	}
	input := []AssistantAttachment{{ResourceID: "logo", AssetID: "logo-asset", Kind: "image", Name: "logo", Purpose: "style", MimeType: "image/fake", Bytes: 1, Width: 4, Height: 3, DurationMs: 999}}
	output, err := s.CanonicalAssistantAttachments("user", "", input)
	if err != nil {
		t.Fatal(err)
	}
	if output[0].MimeType != "image/png" || output[0].Bytes != 321 || output[0].Width != 1200 || output[0].Height != 800 || output[0].DurationMs != 0 || output[0].Purpose != "style" {
		t.Fatalf("untrusted metadata survived: %#v", output)
	}
	if input[0].Bytes != 1 || input[0].Width != 4 || input[0].Height != 3 {
		t.Fatal("input mutated")
	}
	if _, err := s.CanonicalAssistantAttachments("other", "", input); err == nil {
		t.Fatal("foreign resource accepted")
	}
	input[0].Kind = "video"
	if _, err := s.CanonicalAssistantAttachments("user", "", input); err == nil {
		t.Fatal("wrong media kind accepted")
	}
}
