package contextcontract

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func generationFixture() (Envelope, Result) {
	envelope := Envelope{Input: Input{Kind: "image", RawPrompt: "只把猫改成白色。", Preferences: Preferences{RequestID: "request-1", Model: "image-model", Count: 1, Options: map[string]string{"quality": "high"}}}}
	result := Result{SchemaVersion: 1, Status: "ready", RawPrompt: envelope.Input.RawPrompt, Prompt: envelope.Input.RawPrompt, HistoryRevision: "history-1", Operation: "create"}
	return envelope, result
}

func TestGenerationPreferencesPreserveManualImageSizeSelection(t *testing.T) {
	original := Preferences{RequestID: "request-1", Model: "image-model", Count: 1, Options: map[string]string{"size": "9:16"}, ImageSizeManuallySelected: true}
	payload, err := json.Marshal(original)
	if err != nil {
		t.Fatal(err)
	}
	var decoded Preferences
	if err := json.Unmarshal(payload, &decoded); err != nil {
		t.Fatal(err)
	}
	if !decoded.ImageSizeManuallySelected {
		t.Fatalf("manual image size selection was lost: %s", payload)
	}
}

func TestGenerationContextValidation(t *testing.T) {
	envelope, result := generationFixture()
	if err := envelope.ValidateResult(result); err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name   string
		change func(*Envelope, *Result)
	}{
		{"schema", func(_ *Envelope, r *Result) { r.SchemaVersion = 2 }},
		{"raw prompt", func(_ *Envelope, r *Result) { r.RawPrompt += "改写" }},
		{"compiled prompt", func(_ *Envelope, r *Result) { r.Prompt += "自由发挥" }},
		{"revision", func(_ *Envelope, r *Result) { r.HistoryRevision = "" }},
		{"count", func(e *Envelope, _ *Result) { e.Input.Preferences.Count = 0 }},
		{"operation", func(_ *Envelope, r *Result) { r.Operation = "unknown" }},
		{"create reference", func(_ *Envelope, r *Result) { r.References = []Reference{{ResourceID: "image-1", Role: "style"}} }},
		{"duplicate reference", func(_ *Envelope, r *Result) {
			r.Operation = "reference"
			r.References = []Reference{{ResourceID: "image-1", Role: "style"}, {ResourceID: "image-1", Role: "identity"}}
		}},
		{"unknown role", func(_ *Envelope, r *Result) {
			r.Operation = "reference"
			r.References = []Reference{{ResourceID: "image-1", Role: "unknown"}}
		}},
		{"image frame", func(_ *Envelope, r *Result) {
			r.Operation = "reference"
			r.References = []Reference{{ResourceID: "image-1", Role: "first-frame"}}
		}},
		{"video edit", func(e *Envelope, r *Result) {
			e.Input.Kind = "video"
			r.Operation = "edit"
			r.References = []Reference{{ResourceID: "image-1", Role: "edit-target"}}
		}},
		{"unbound constraint", func(_ *Envelope, r *Result) {
			r.Constraints = []Constraint{{Text: "保留背景"}}
			r.Prompt = Compile(r.RawPrompt, r.Constraints)
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			e, r := generationFixture()
			tt.change(&e, &r)
			if e.ValidateResult(r) == nil {
				t.Fatal("expected rejection")
			}
		})
	}
	result.Operation = "edit"
	result.References = []Reference{{ResourceID: "image-1", Role: "edit-target"}}
	result.Constraints = []Constraint{{TurnID: "turn-1", Text: "保留构图"}}
	result.Prompt = Compile(result.RawPrompt, result.Constraints)
	if err := envelope.ValidateResult(result); err != nil {
		t.Fatal(err)
	}
}

func TestGenerationContextClarification(t *testing.T) {
	envelope, _ := generationFixture()
	result := Result{Status: "needs_clarification", Question: "需要修改哪张图片？"}
	if err := envelope.ValidateResult(result); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []Result{{Status: "needs_clarification"}, {Status: "needs_clarification", Question: "哪张？", Prompt: "猜测"}, {Status: "needs_clarification", Question: "哪张？", References: []Reference{{ResourceID: "image-1", Role: "style"}}}} {
		if envelope.ValidateResult(invalid) == nil {
			t.Fatal("expected clarification rejection")
		}
	}
}

func TestGenerationContextNotGeneration(t *testing.T) {
	envelope, _ := generationFixture()
	if err := envelope.ValidateResult(Result{Status: StatusNotGeneration, Reply: "前面聊到主角是一只橘猫。"}); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []Result{
		{Status: StatusNotGeneration},
		{Status: StatusNotGeneration, Reply: "   "},
		{Status: StatusNotGeneration, Reply: strings.Repeat("长", NotGenerationReplyMaxBytes)},
		{Status: StatusNotGeneration, Reply: "好的", Prompt: "猜测"},
		{Status: StatusNotGeneration, Reply: "好的", Operation: "create"},
		{Status: StatusNotGeneration, Reply: "好的", Question: "哪张？"},
		{Status: StatusNotGeneration, Reply: "好的", References: []Reference{{ResourceID: "image-1", Role: "style"}}},
		{Status: "needs_clarification", Question: "哪张？", Reply: "顺便回答"},
	} {
		if envelope.ValidateResult(invalid) == nil {
			t.Fatalf("expected rejection: %#v", invalid.Status)
		}
	}
}

func TestGenerationContextOptionsAndUserPrompt(t *testing.T) {
	got := Options(map[string]any{"quality": "high", "transparentBackground": false, "seedreamMaxImages": 0, "apiKey": "secret", "url": "private"})
	want := map[string]string{"quality": "high", "transparentBackground": "false", "seedreamMaxImages": "0"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("options: %#v", got)
	}
	if got := UserPrompt(" 前文 @[skill:plugin/example] 后文\n"); got != " 前文  后文\n" {
		t.Fatalf("prompt changed: %q", got)
	}
	if !IsAllowedOption("seedreamOutputFormat") || IsAllowedOption("apiKey") {
		t.Fatal("option allowlist drifted")
	}
}

func TestGenerationExecutionPromptNumbersEachMediaKind(t *testing.T) {
	result := Result{Prompt: "生成视频", References: []Reference{{ResourceID: "video-1", Role: "motion"}, {ResourceID: "image-1", Role: "identity"}, {ResourceID: "audio-1", Role: "audio"}, {ResourceID: "image-2", Role: "style"}}}
	got := ExecutionPrompt(result, map[string]string{"video-1": "video", "image-1": "image", "audio-1": "audio", "image-2": "image"})
	for _, part := range []string{"视频1：动作参考", "图片1：主体一致性参考", "音频1：声音参考", "图片2：风格参考"} {
		if !strings.Contains(got, part) {
			t.Fatalf("missing %q in %q", part, got)
		}
	}
}
