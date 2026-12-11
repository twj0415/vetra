package contextcontract

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func continuitySnapshot(t *testing.T, change func(map[string]any)) Snapshot {
	t.Helper()
	sum := sha256.Sum256([]byte("海报 竖版9:16"))
	hash := hex.EncodeToString(sum[:])
	doc := map[string]any{
		"schemaVersion": 1, "contextEpoch": "epoch", "revision": 3, "scope": "creation:user:chat", "sessionId": "durable:test", "focusId": "work",
		"workItems":   []any{map[string]any{"id": "work", "status": "active", "contextEpoch": "epoch"}},
		"sources":     []any{map[string]any{"id": "source", "turnId": "origin", "entryId": 1, "hash": hash, "processed": true, "workItemId": "work", "contextEpoch": "epoch"}},
		"constraints": []any{map[string]any{"workItemId": "work", "status": "active", "text": "竖版9:16", "evidence": "user_statement", "source": map[string]any{"id": "source", "turnId": "origin", "entryId": 1, "hash": hash, "contextEpoch": "epoch", "scope": "creation:user:chat", "sessionId": "durable:test", "startByte": 7, "endByte": 17}}},
	}
	if change != nil {
		change(doc)
	}
	raw, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	canonical, err := CanonicalJSON(raw)
	if err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(canonical)
	return Snapshot{SchemaVersion: 1, ContextEpoch: "epoch", Revision: 3, Hash: hex.EncodeToString(digest[:]), WorkItemID: "work", CanonicalJSON: string(canonical)}
}

func TestContinuityCanonicalJSON(t *testing.T) {
	raw, err := CanonicalJSON([]byte(`{"z":"中文\n <>&","a":[1,true]}`))
	if err != nil || string(raw) != `{"a":[1,true],"z":"中文\n \u003c\u003e\u0026"}` {
		t.Fatalf("canonical bytes: %s, %v", raw, err)
	}
	for _, input := range []string{`{} {}`, `{"n":1.5}`, `{"n":9007199254740992}`} {
		if _, err := CanonicalJSON([]byte(input)); err == nil {
			t.Fatalf("accepted invalid canonical input %s", input)
		}
	}
}

func TestContinuitySnapshotBindsIdentityAndExactBytes(t *testing.T) {
	valid := continuitySnapshot(t, nil)
	if err := valid.Validate("creation:user:chat", "durable:test"); err != nil {
		t.Fatal(err)
	}
	for name, mutate := range map[string]func(*Snapshot){
		"hash":         func(s *Snapshot) { s.Hash = strings.Repeat("0", 64) },
		"revision":     func(s *Snapshot) { s.Revision++ },
		"epoch":        func(s *Snapshot) { s.ContextEpoch = "other" },
		"work":         func(s *Snapshot) { s.WorkItemID = "other" },
		"noncanonical": func(s *Snapshot) { s.CanonicalJSON += " " },
		"budget":       func(s *Snapshot) { s.ReserveTokens = -1 },
	} {
		t.Run(name, func(t *testing.T) {
			s := valid
			mutate(&s)
			if s.Validate("creation:user:chat", "durable:test") == nil {
				t.Fatal("accepted changed snapshot")
			}
		})
	}
	if valid.Validate("creation:other:chat", "durable:test") == nil || valid.Validate("creation:user:chat", "durable:other") == nil {
		t.Fatal("accepted foreign scope/session")
	}
}

func TestContinuityConstraintRequiresLiveOwnedSourceAnchor(t *testing.T) {
	selected := []Constraint{{TurnID: "origin", Text: "竖版9:16"}}
	valid := continuitySnapshot(t, nil)
	turns, err := valid.SourceTurns(selected)
	if err != nil || !reflect.DeepEqual(turns, []string{"origin"}) {
		t.Fatalf("source turns: %v %v", turns, err)
	}
	cases := map[string]func(map[string]any){
		"completed":   func(doc map[string]any) { doc["workItems"].([]any)[0].(map[string]any)["status"] = "completed" },
		"conflict":    func(doc map[string]any) { doc["constraints"].([]any)[0].(map[string]any)["status"] = "conflict" },
		"unprocessed": func(doc map[string]any) { doc["sources"].([]any)[0].(map[string]any)["processed"] = false },
		"other-work":  func(doc map[string]any) { doc["sources"].([]any)[0].(map[string]any)["workItemId"] = "other" },
		"other-epoch": func(doc map[string]any) { doc["sources"].([]any)[0].(map[string]any)["contextEpoch"] = "other" },
		"inference":   func(doc map[string]any) { doc["constraints"].([]any)[0].(map[string]any)["evidence"] = "inference" },
		"bad-utf8-range": func(doc map[string]any) {
			doc["constraints"].([]any)[0].(map[string]any)["source"].(map[string]any)["endByte"] = 16
		},
		"foreign-anchor": func(doc map[string]any) {
			doc["constraints"].([]any)[0].(map[string]any)["source"].(map[string]any)["sessionId"] = "durable:other"
		},
	}
	for name, change := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := continuitySnapshot(t, change).SourceTurns(selected); err == nil {
				t.Fatal("accepted invalid source")
			}
		})
	}
	if _, err := valid.SourceTurns([]Constraint{{TurnID: "origin", Text: "横版16:9"}}); err == nil {
		t.Fatal("accepted invented constraint")
	}
}
