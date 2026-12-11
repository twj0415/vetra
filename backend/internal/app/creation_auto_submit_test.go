package app

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"infinite-canvas/backend/internal/contextcontract"
	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
)

func preparedTemplateTurn(t *testing.T, conversation, turnID, requestID string) (*Service, *gorm.DB) {
	t.Helper()
	s, db, _, _ := creationTestService(t)
	for _, item := range []any{
		&model.CreationConversation{UserID: "user", ConversationID: conversation, Revision: 1, RuntimeKind: "durable", Document: `{"id":"` + conversation + `","messages":[]}`},
		&model.Resource{ID: "ref-image", UserID: "user", Kind: "image", Status: model.ResourceStatusReady, MimeType: "image/png", Size: 1234, Width: 1024, Height: 1024},
	} {
		if err := db.Create(item).Error; err != nil {
			t.Fatal(err)
		}
	}
	prompt := "参考图片画一只猫"
	options := map[string]string{"size": "1824x1024", "quality": "medium"}
	result := contextcontract.Result{SchemaVersion: 1, Status: "ready", RawPrompt: prompt, Prompt: prompt, HistoryRevision: "h", Operation: "reference",
		References: []contextcontract.Reference{{ResourceID: "ref-image", Role: "style"}}}
	template := &contextcontract.Template{Type: "canvas_image", Operation: "image", Model: "test-image", Input: map[string]any{"mode": "image", "prompt": prompt,
		"config": map[string]any{"model": "test-image", "count": "1", "provider": "custom", "interfaceType": "openai-images", "baseUrl": "https://example.com/v1", "apiKey": "test-only-secret", "size": "1824x1024", "quality": "medium"}}}
	envelope := contextcontract.Envelope{Input: contextcontract.Input{Kind: "image", RawPrompt: prompt,
		Preferences: contextcontract.Preferences{RequestID: requestID, Model: "test-image", Count: 1, Options: options}, Template: template}, Result: &result}
	raw, err := json.Marshal(envelope)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.AssistantTurn{TurnID: turnID, UserID: "user", ScopeKind: "creation", ScopeID: conversation, State: "settled", ContextJSON: string(raw)}).Error; err != nil {
		t.Fatal(err)
	}
	return s, db
}

func TestAutoSubmitCreationGenerationAdmitsOnceWithoutTheUI(t *testing.T) {
	s, db := preparedTemplateTurn(t, "auto-chat", "auto-prepared", "auto-request")
	detail, err := s.AutoSubmitCreationGeneration("user", "auto-prepared")
	if err != nil {
		t.Fatal(err)
	}
	if detail == nil || detail.Run.Status != "submitted" || len(detail.Submissions) != 1 || detail.Submissions[0].TaskID == nil {
		t.Fatalf("not submitted: %#v", detail)
	}
	again, err := s.AutoSubmitCreationGeneration("user", "auto-prepared")
	if err != nil || again.Run.ID != detail.Run.ID {
		t.Fatalf("repeat: %v", err)
	}
	var task model.Task
	if err := db.First(&task, "id = ?", *detail.Submissions[0].TaskID).Error; err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(task.InputJSON, "resource:ref-image") || strings.Contains(task.InputJSON, "test-only-secret") {
		t.Fatal("reference missing or credential persisted")
	}
	var count int64
	if err := db.Model(&model.Task{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("tasks: %d %v", count, err)
	}
	if _, err := s.AutoSubmitCreationGeneration("intruder", "auto-prepared"); err == nil {
		t.Fatal("foreign user submitted")
	}
}

func TestAutoSubmitRespectsAFencedRequestAndRecoveryResumesStrandedOnes(t *testing.T) {
	s, db := preparedTemplateTurn(t, "fenced-chat", "fenced-prepared", "fenced-request")
	if _, err := s.ResolveCreationChatGeneration("user", "fenced-chat", "fenced-request"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AutoSubmitCreationGeneration("user", "fenced-prepared"); err == nil {
		t.Fatal("fenced request submitted")
	}
	if err := s.RecoverPendingCreationSubmissions(0); err != nil {
		t.Fatal(err)
	}
	var count int64
	if err := db.Model(&model.Task{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("fenced request admitted by recovery: %d", count)
	}

	s, db = preparedTemplateTurn(t, "stranded-chat", "stranded-prepared", "stranded-request")
	if err := s.RecoverPendingCreationSubmissions(0); err != nil {
		t.Fatal(err)
	}
	if err := s.RecoverPendingCreationSubmissions(0); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.Task{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("recovery admitted %d tasks", count)
	}
}

func TestRecoveryIgnoresRequestsOutsideItsWindow(t *testing.T) {
	s, db := preparedTemplateTurn(t, "old-chat", "old-prepared", "old-request")
	if err := db.Model(&model.AssistantTurn{}).Where("turn_id = ?", "old-prepared").UpdateColumn("updated_at", time.Now().Add(-2*creationRecoveryWindow)).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.RecoverPendingCreationSubmissions(0); err != nil {
		t.Fatal(err)
	}
	var count int64
	if err := db.Model(&model.Task{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("stale request admitted by recovery: %d %v", count, err)
	}
}

func TestRecoveryStopsRetryingARequestThatKeepsFailing(t *testing.T) {
	s, db := preparedTemplateTurn(t, "failing-chat", "failing-prepared", "failing-request")
	// Without its reference the submission fails before any run is created.
	if err := db.Unscoped().Delete(&model.Resource{}, "id = ?", "ref-image").Error; err != nil {
		t.Fatal(err)
	}
	for i := 0; i < creationRecoveryMaxFailures+2; i++ {
		if err := s.RecoverPendingCreationSubmissions(0); err != nil {
			t.Fatal(err)
		}
	}
	if got := s.creationRecoveryFailureCount("failing-prepared"); got != creationRecoveryMaxFailures {
		t.Fatalf("failures recorded %d, want %d", got, creationRecoveryMaxFailures)
	}
	// The cause clears, but the request the user was told failed stays unsubmitted.
	if err := db.Create(&model.Resource{ID: "ref-image", UserID: "user", Kind: "image", Status: model.ResourceStatusReady, MimeType: "image/png", Size: 1234, Width: 1024, Height: 1024}).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.RecoverPendingCreationSubmissions(0); err != nil {
		t.Fatal(err)
	}
	var count int64
	if err := db.Model(&model.Task{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("request admitted after its failure cap: %d %v", count, err)
	}
	// Leaving the window forgets the counter.
	if err := db.Model(&model.AssistantTurn{}).Where("turn_id = ?", "failing-prepared").UpdateColumn("updated_at", time.Now().Add(-2*creationRecoveryWindow)).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.RecoverPendingCreationSubmissions(0); err != nil {
		t.Fatal(err)
	}
	if got := s.creationRecoveryFailureCount("failing-prepared"); got != 0 {
		t.Fatalf("counter kept outside the window: %d", got)
	}
}
