package assistantturns_test

import (
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/repository"
	"infinite-canvas/backend/internal/skills"
	"strings"
	"testing"
)

func TestDynamicallyReadSkillPinsSurviveRestartWithoutChangingReplay(t *testing.T) {
	fx := openTurnFixture(t)
	const turnID = "11223344aabbccdd"
	const sessionID = "durable:12345678-1234-1234-1234-123456789abc"
	if _, err := fx.turns.Begin(fx.userID, fx.canvasID, turnID, assistantturns.Input{}); err != nil {
		t.Fatal(err)
	}
	pin := skills.Pin{SkillID: "discovered", VersionID: "version-one", ContentHash: strings.Repeat("d", 64)}
	if err := fx.turns.RecordSkillRead(fx.userID, turnID, pin); err != nil {
		t.Fatal(err)
	}
	if err := fx.turns.RecordSkillRead("foreign", turnID, pin); err == nil {
		t.Fatal("foreign skill read was recorded")
	}
	if err := fx.turns.RecordSkillRead(fx.userID, turnID, pin); err != nil {
		t.Fatal(err)
	}
	changed := pin
	changed.VersionID = "version-two"
	if err := fx.turns.RecordSkillRead(fx.userID, turnID, changed); err == nil {
		t.Fatal("one round accepted two versions of a skill")
	}
	reopened := assistantturns.New(assistantturns.NewStore(repository.New(fx.db)), testCanvasFactory{base: fx.canvas}, "")
	if _, err := reopened.Begin(fx.userID, fx.canvasID, turnID, assistantturns.Input{}); err != nil {
		t.Fatalf("original request replay changed after skill read: %v", err)
	}
	scope, ok, err := reopened.ScopeForHost(fx.userID, turnID)
	if err != nil || !ok || len(scope.SkillPins) != 1 || scope.SkillPins[0].Identity() != pin.Identity() {
		t.Fatalf("restored scope=%+v ok=%v err=%v", scope, ok, err)
	}
	if err := reopened.BindDurableSession(fx.userID, turnID, sessionID, false); err != nil {
		t.Fatal(err)
	}
	if err := reopened.Finalize(turnID); err != nil {
		t.Fatal(err)
	}
	if err := reopened.RecordSkillRead(fx.userID, turnID, pin); err == nil {
		t.Fatal("closed round accepted another skill read")
	}
	const nextID = "11223344aabbccee"
	if _, err := reopened.Begin(fx.userID, fx.canvasID, nextID, assistantturns.Input{}); err != nil {
		t.Fatal(err)
	}
	if err := reopened.BindDurableSession(fx.userID, nextID, sessionID, false); err != nil {
		t.Fatal(err)
	}
	scope, ok, err = reopened.ScopeForHost(fx.userID, nextID)
	if err != nil || !ok || len(scope.SkillPins) != 0 || len(scope.SessionSkillPins) != 1 {
		t.Fatalf("new task forced old skill or lost history: %+v %v", scope, err)
	}
}
