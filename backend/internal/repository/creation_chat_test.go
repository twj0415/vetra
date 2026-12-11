package repository

import (
	"errors"
	"fmt"
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"
)

func TestChatReferencedResourcesAcceptsEmptyTurnReferences(t *testing.T) {
	repo, db := newAdmissionRepo(t)
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = pool.Close() })
	if err := db.AutoMigrate(&model.AssistantTurn{}); err != nil {
		t.Fatal(err)
	}
	for index, raw := range []string{"", "  ", "[]", "null"} {
		chatID := fmt.Sprintf("chat-%d", index)
		turn := model.AssistantTurn{TurnID: fmt.Sprintf("turn-%d", index), UserID: "user", ScopeKind: "creation", ScopeID: chatID, ReferencedAssetIDs: raw}
		if err := db.Create(&turn).Error; err != nil {
			t.Fatal(err)
		}
		resources, err := repo.ChatReferencedResources("user", chatID)
		if err != nil || len(resources) != 0 {
			t.Fatalf("empty references %q: resources=%v error=%v", raw, resources, err)
		}
	}
	corrupt := model.AssistantTurn{TurnID: "corrupt", UserID: "user", ScopeKind: "creation", ScopeID: "corrupt-chat", ReferencedAssetIDs: "{"}
	if err := db.Create(&corrupt).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := repo.ChatReferencedResources("user", "corrupt-chat"); err == nil {
		t.Fatal("malformed nonempty references must still fail")
	}
}

func TestChatReferencedResourcesPreservesScopeWithEmptyEarlierTurn(t *testing.T) {
	repo, db := newAdmissionRepo(t)
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = pool.Close() })
	if err := db.AutoMigrate(&model.AssistantTurn{}); err != nil {
		t.Fatal(err)
	}
	assets := []model.Asset{
		{ID: "owned", UserID: "user", PayloadJSON: `{"resourceId":"owned-resource"}`},
		{ID: "foreign", UserID: "foreign", PayloadJSON: `{"resourceId":"foreign-resource"}`},
		{ID: "other-chat", UserID: "user", PayloadJSON: `{"resourceId":"other-resource"}`},
		{ID: "undone", UserID: "user", PayloadJSON: `{"resourceId":"undone-resource"}`},
	}
	if err := db.Create(&assets).Error; err != nil {
		t.Fatal(err)
	}
	turns := []model.AssistantTurn{
		{TurnID: "greeting", UserID: "user", ScopeKind: "creation", ScopeID: "chat"},
		{TurnID: "attachment", UserID: "user", ScopeKind: "creation", ScopeID: "chat", ReferencedAssetIDs: `["owned","foreign"]`},
		{TurnID: "another-chat", UserID: "user", ScopeKind: "creation", ScopeID: "other", ReferencedAssetIDs: `["other-chat"]`},
		{TurnID: "undone", UserID: "user", ScopeKind: "creation", ScopeID: "chat", Undone: true, ReferencedAssetIDs: `["undone"]`},
	}
	if err := db.Create(&turns).Error; err != nil {
		t.Fatal(err)
	}
	resources, err := repo.ChatReferencedResources("user", "chat")
	if err != nil || len(resources) != 1 || !resources["owned-resource"] {
		t.Fatalf("reference scope changed: %v %v", resources, err)
	}
}

func TestChatDraftQueriesLatestHundredAndProtectsReferences(t *testing.T) {
	repo, db := newAdmissionRepo(t)
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = pool.Close() })
	if err := db.AutoMigrate(&model.CreationRun{}, &model.CreationSubmission{}); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	for i := 0; i < 105; i++ {
		run := model.CreationRun{ID: fmt.Sprintf("run-%03d", i), UserID: "user", ConversationID: "chat", ClientKey: fmt.Sprintf("key-%03d", i), StateJSON: `{"references":["reference"]}`, CreatedAt: now}
		if err := db.Create(&run).Error; err != nil {
			t.Fatal(err)
		}
		submission := model.CreationSubmission{ID: fmt.Sprintf("item-%03d", i), UserID: "user", RunID: run.ID, ItemKey: "one"}
		if err := db.Create(&submission).Error; err != nil {
			t.Fatal(err)
		}
	}
	runs, err := repo.ChatCreationRuns("user", "chat")
	if err != nil || len(runs) != 100 || runs[0].ID != "run-005" || runs[99].ID != "run-104" {
		t.Fatalf("latest drafts missing: %d %v", len(runs), err)
	}
	items, err := repo.ChatCreationSubmissions("user", "chat")
	if err != nil || len(items) != 100 {
		t.Fatalf("unbounded submissions: %d %v", len(items), err)
	}
	older, err := repo.ChatCreationRuns("user", "chat", runs[0].ID)
	if err != nil || len(older) != 5 || older[0].ID != "run-000" || older[4].ID != "run-004" {
		t.Fatalf("older drafts skipped or overlapped: %v %v", older, err)
	}
	olderItems, err := repo.ChatCreationSubmissions("user", "chat", runs[0].ID)
	if err != nil || len(olderItems) != 5 {
		t.Fatalf("older submissions do not match page: %d %v", len(olderItems), err)
	}
	if _, err := repo.ChatCreationRuns("foreign", "chat", runs[0].ID); err == nil {
		t.Fatal("foreign cursor accepted")
	}
	if err := guardTaskResourceReferences(db, "user", []string{"reference"}, true); !errors.Is(err, ErrResourceCleanupStillReferenced) {
		t.Fatalf("draft reference deleted: %v", err)
	}
	if err := guardTaskResourceReferences(db, "foreign", []string{"reference"}, true); err != nil {
		t.Fatalf("cross-owner reference leaked: %v", err)
	}
}
