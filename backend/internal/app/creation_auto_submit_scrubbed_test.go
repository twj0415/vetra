package app

import (
	"encoding/json"
	"errors"
	"testing"

	"gorm.io/gorm"

	"infinite-canvas/backend/internal/contextcontract"
	"infinite-canvas/backend/internal/creation"
	"infinite-canvas/backend/internal/model"
)

// The real handler scrubs credentials from the frozen template. For a
// browser-configured channel Go has no key, so auto-submit must leave the
// request to the UI without creating a draft that would block it.
func TestAutoSubmitLeavesScrubbedCustomChannelToTheUI(t *testing.T) {
	s, db := preparedTemplateTurn(t, "scrub-chat", "scrub-prepared", "scrub-request")
	var turn model.AssistantTurn
	if err := db.First(&turn, "turn_id = ?", "scrub-prepared").Error; err != nil {
		t.Fatal(err)
	}
	envelope, err := contextcontract.Decode(turn.ContextJSON)
	if err != nil {
		t.Fatal(err)
	}
	contextcontract.ScrubTemplate(envelope.Input.Template)
	raw, _ := json.Marshal(envelope)
	if err := db.Model(&turn).Update("context_json", string(raw)).Error; err != nil {
		t.Fatal(err)
	}
	detail, err := s.AutoSubmitCreationGeneration("user", "scrub-prepared")
	if err != nil || detail != nil {
		t.Fatalf("scrubbed custom channel must be left to the UI: detail=%v err=%v", detail, err)
	}
	if _, lookupErr := s.repo.CreationRunByClientKey("user", creation.ChatClientKey("scrub-chat", "scrub-request")); !errors.Is(lookupErr, gorm.ErrRecordNotFound) {
		t.Fatalf("auto-submit left a draft that blocks the UI submission: %v", lookupErr)
	}
	if err := s.RecoverPendingCreationSubmissions(0); err != nil {
		t.Fatal(err)
	}
	if _, lookupErr := s.repo.CreationRunByClientKey("user", creation.ChatClientKey("scrub-chat", "scrub-request")); !errors.Is(lookupErr, gorm.ErrRecordNotFound) {
		t.Fatalf("recovery left a draft that blocks the UI submission: %v", lookupErr)
	}
}
