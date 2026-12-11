package assistantturns_test

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"reflect"
	"testing"

	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/contextcontract"
	"infinite-canvas/backend/internal/model"
)

func TestGenerationContextSnapshotChecksPersistedSourceOwnership(t *testing.T) {
	for _, scenario := range []string{"valid", "foreign-owner", "foreign-scope", "foreign-session", "undone"} {
		t.Run(scenario, func(t *testing.T) {
			fx := openTurnFixture(t)
			scope := assistantturns.BusinessScope{Kind: "creation", ID: "context-snapshot-chat"}
			if err := fx.db.Create(&model.CreationConversation{UserID: fx.userID, ConversationID: scope.ID, Revision: 1, RuntimeKind: "durable", Document: `{"id":"context-snapshot-chat","messages":[]}`}).Error; err != nil {
				t.Fatal(err)
			}
			const sessionID = "durable:12345678-1234-1234-1234-123456789abc"
			const sourceID = "aabbccdd11223401"
			const turnID = "aabbccdd11223402"
			if _, err := fx.turns.Begin(fx.userID, "", sourceID, assistantturns.Input{BusinessScope: scope, PermissionMode: "read-only"}); err != nil {
				t.Fatal(err)
			}
			if err := fx.turns.BindDurableSession(fx.userID, sourceID, sessionID, false); err != nil {
				t.Fatal(err)
			}
			if err := fx.turns.Finalize(sourceID); err != nil {
				t.Fatal(err)
			}
			envelope := contextcontract.Envelope{Input: contextcontract.Input{Kind: "image", RawPrompt: "生成海报", Preferences: contextcontract.Preferences{RequestID: "snapshot-request", Model: "image-model", Count: 1}}}
			raw, err := json.Marshal(envelope)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := fx.turns.Begin(fx.userID, "", turnID, assistantturns.Input{BusinessScope: scope, PermissionMode: "read-only", ContextJSON: string(raw)}); err != nil {
				t.Fatal(err)
			}
			if err := fx.turns.BindDurableSession(fx.userID, turnID, sessionID, false); err != nil {
				t.Fatal(err)
			}
			sum := sha256.Sum256([]byte("竖版9:16"))
			sourceHash := hex.EncodeToString(sum[:])
			runtimeKey := scope.RuntimeKey(fx.userID)
			doc := map[string]any{
				"schemaVersion": 1, "contextEpoch": "epoch", "revision": 3, "scope": runtimeKey, "sessionId": sessionID, "focusId": "work",
				"workItems":   []any{map[string]any{"id": "work", "status": "active", "contextEpoch": "epoch"}},
				"sources":     []any{map[string]any{"id": "source", "turnId": sourceID, "entryId": 1, "hash": sourceHash, "processed": true, "workItemId": "work", "contextEpoch": "epoch"}},
				"constraints": []any{map[string]any{"workItemId": "work", "status": "active", "text": "竖版9:16", "evidence": "user_statement", "source": map[string]any{"id": "source", "turnId": sourceID, "entryId": 1, "hash": sourceHash, "contextEpoch": "epoch", "scope": runtimeKey, "sessionId": sessionID, "startByte": 0, "endByte": len("竖版9:16")}}},
			}
			docJSON, err := json.Marshal(doc)
			if err != nil {
				t.Fatal(err)
			}
			canonical, err := contextcontract.CanonicalJSON(docJSON)
			if err != nil {
				t.Fatal(err)
			}
			digest := sha256.Sum256(canonical)
			result := contextcontract.Result{SchemaVersion: 1, Status: "ready", RawPrompt: envelope.Input.RawPrompt, HistoryRevision: "history-1", Operation: "create", Constraints: []contextcontract.Constraint{{TurnID: sourceID, Text: "竖版9:16"}}, ContextSnapshot: &contextcontract.Snapshot{SchemaVersion: 1, ContextEpoch: "epoch", Revision: 3, Hash: hex.EncodeToString(digest[:]), WorkItemID: "work", CanonicalJSON: string(canonical)}}
			result.Prompt = contextcontract.Compile(result.RawPrompt, result.Constraints)
			changes := map[string]any{}
			switch scenario {
			case "foreign-owner":
				changes["user_id"] = "foreign"
			case "foreign-scope":
				changes["scope_id"] = "another-chat"
			case "foreign-session":
				changes["durable_session_id"] = "durable:22345678-1234-1234-1234-123456789abc"
			case "undone":
				changes["undone"] = true
			}
			if len(changes) != 0 {
				if err := fx.db.Model(&model.AssistantTurn{}).Where("turn_id = ?", sourceID).Updates(changes).Error; err != nil {
					t.Fatal(err)
				}
			}
			err = fx.turns.CompleteGenerationContext(fx.userID, turnID, result)
			if scenario != "valid" {
				var conflict *assistantturns.Error
				if !errors.As(err, &conflict) || conflict.Reason != assistantturns.ReasonContext {
					t.Fatalf("expected source ownership conflict, got %v", err)
				}
				record, loadErr := fx.turns.Load(turnID)
				if loadErr != nil || record.State != assistantturns.StateOpen {
					t.Fatalf("rejection changed preparation state: %s %v", record.State, loadErr)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			reopened := fx.reopen(t)
			record, err := reopened.turns.Load(turnID)
			if err != nil {
				t.Fatal(err)
			}
			stored, err := contextcontract.Decode(record.ContextJSON)
			if err != nil || stored.Result == nil || !reflect.DeepEqual(stored.Result.ContextSnapshot, result.ContextSnapshot) {
				t.Fatalf("snapshot did not survive restart: %+v %v", stored.Result, err)
			}
			if err := reopened.turns.CompleteGenerationContext(fx.userID, turnID, result); err != nil {
				t.Fatalf("replayed completion failed: %v", err)
			}
		})
	}
}
