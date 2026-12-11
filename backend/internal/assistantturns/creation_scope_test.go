package assistantturns_test

import (
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/conversation"
	"infinite-canvas/backend/internal/model"
	"testing"
)

func TestCreationScopeKeepsReferencesAcrossEmptyTurns(t *testing.T) {
	fx := openTurnFixture(t)
	chat, err := conversation.New(conversation.NewStore(fx.repo)).CreateAssistant(fx.userID)
	if err != nil {
		t.Fatal(err)
	}
	for _, turnID := range []string{"ca1122", "ca2233", "ca3344"} {
		input := assistantturns.Input{BusinessScope: assistantturns.BusinessScope{Kind: "creation", ID: chat.ID}}
		if turnID == "ca1122" {
			input.AssetIDs = []string{"reference-asset"}
		}
		if _, err := fx.turns.Begin(fx.userID, "", turnID, input); err != nil {
			t.Fatal(err)
		}
		scope, ok, err := fx.turns.ScopeForHost(fx.userID, turnID)
		if err != nil || !ok || scope.BusinessScope != input.BusinessScope {
			t.Fatalf("creation scope: %+v ok=%v err=%v", scope, ok, err)
		}
		if !contains(scope.AssetIDs, "reference-asset") {
			t.Fatal("previous attachment reference was lost")
		}
		if err := fx.turns.Finalize(turnID); err != nil {
			t.Fatal(err)
		}
	}
}

func TestCreationScopeRejectsCorruptStoredReferences(t *testing.T) {
	fx := openTurnFixture(t)
	chat, err := conversation.New(conversation.NewStore(fx.repo)).CreateAssistant(fx.userID)
	if err != nil {
		t.Fatal(err)
	}
	input := assistantturns.Input{BusinessScope: assistantturns.BusinessScope{Kind: "creation", ID: chat.ID}}
	for _, id := range []string{"ab1122", "ab2233"} {
		if _, err := fx.turns.Begin(fx.userID, "", id, input); err != nil {
			t.Fatal(err)
		}
	}
	if err := fx.db.Model(&model.AssistantTurn{}).Where("turn_id = ?", "ab1122").Update("referenced_asset_ids", "broken-json").Error; err != nil {
		t.Fatal(err)
	}
	if _, ok, err := fx.turns.ScopeForHost(fx.userID, "ab2233"); err == nil || ok {
		t.Fatalf("corrupt previous references accepted: ok=%v err=%v", ok, err)
	}
}

func TestCreationTurnHasNoCanvasAndKeepsOwnedSession(t *testing.T) {
	fx := openTurnFixture(t)
	service := conversation.New(conversation.NewStore(fx.repo))
	chat, err := service.CreateAssistant(fx.userID)
	if err != nil {
		t.Fatal(err)
	}
	scope := assistantturns.BusinessScope{Kind: "creation", ID: chat.ID}
	input := assistantturns.Input{BusinessScope: scope, ClientRequestID: "request-1", RequestHash: "hash-1"}
	if _, err := fx.turns.Begin(fx.userID, "", "ab1234", input); err != nil {
		t.Fatal(err)
	}
	if _, err := fx.turns.Begin(fx.userID, "", "ab1234", input); err != nil {
		t.Fatal(err)
	}
	changed := input
	history, err := fx.turns.History(fx.userID, "", "ab1234")
	if err != nil || history == nil || history.ClientRequestID != input.ClientRequestID {
		t.Fatalf("request identity missing from owned history: %+v %v", history, err)
	}
	if foreign, err := fx.turns.History("foreign", "", "ab1234"); err != nil || foreign != nil {
		t.Fatalf("foreign history exposed request identity: %+v %v", foreign, err)
	}
	changed.RequestHash = "changed"
	if _, err := fx.turns.Begin(fx.userID, "", "ab1234", changed); err == nil {
		t.Fatal("changed request accepted")
	}
	if _, err := fx.turns.Begin("foreign", "", "bc1234", input); err == nil {
		t.Fatal("foreign conversation accepted")
	}
	state, err := fx.turns.RuntimeState(fx.userID, "ab1234")
	if err != nil || !state.Open || state.CanvasID != "" || state.Scope != scope {
		t.Fatalf("state: %+v %v", state, err)
	}
	if state.RuntimeKey == scope.ID || state.RuntimeKey == scope.RuntimeKey("foreign") {
		t.Fatal("runtime identity not isolated")
	}
	if err := fx.turns.BindDurableSession(fx.userID, "ab1234", "durable:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", false); err != nil {
		t.Fatal(err)
	}
	if err := fx.turns.BindDurableSession(fx.userID, "ab1234", "durable:bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee", false); err == nil {
		t.Fatal("session moved")
	}
	if err := fx.turns.Finalize("ab1234"); err != nil {
		t.Fatal(err)
	}
	state, err = fx.turns.RuntimeState(fx.userID, "ab1234")
	if err != nil || state.Open {
		t.Fatalf("settlement: %+v %v", state, err)
	}
}
