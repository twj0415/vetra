package contextcontract

import (
	"encoding/json"
	"strings"
	"testing"
)

func readyResult() Result {
	constraints := []Constraint{{TurnID: "earlier", Text: "保留暖光"}}
	return Result{SchemaVersion: 1, Status: "ready", RawPrompt: "一只狗", Prompt: Compile("一只狗", constraints), HistoryRevision: "rev", Operation: "create", Constraints: constraints}
}

func TestRemovedPromptStyleDoesNotOverrideUserPrompt(t *testing.T) {
	if err := (Envelope{Input: Input{Kind: "image", RawPrompt: "一只狗", Preferences: Preferences{RequestID: "request", Model: "image-model", Count: 1}}}).ValidateResult(readyResult()); err != nil {
		t.Fatal(err)
	}
	if got := ExecutionPrompt(readyResult(), nil); got != "一只狗\n[继承的用户约束] 保留暖光" {
		t.Fatalf("execution prompt changed: %q", got)
	}
	var legacy Result
	if err := json.Unmarshal([]byte(`{"prompt":"用户输入","polishedPrompt":"旧自动润色"}`), &legacy); err != nil {
		t.Fatal(err)
	}
	if legacy.BasePrompt() != "用户输入" {
		t.Fatalf("legacy polish replaced the prompt: %q", legacy.BasePrompt())
	}
	var preferences Preferences
	if err := json.Unmarshal([]byte(`{"requestId":"r","promptStyle":"polish"}`), &preferences); err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(preferences)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "promptStyle") {
		t.Fatalf("removed preference is still serialized: %s", encoded)
	}
}
