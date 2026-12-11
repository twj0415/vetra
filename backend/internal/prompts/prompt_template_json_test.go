package prompts

import (
	"strings"
	"testing"
)

func TestExtractJSONTextSkipsProseAndMarkdownFence(t *testing.T) {
	raw := "先说明一下，{这不是有效 JSON}。\n```json\n{\"characters\":[{\"name\":\"林夏\",\"aliases\":[]}]}\n```\n"
	got, err := extractJSONText(raw)
	if err != nil {
		t.Fatalf("extractJSONText() error = %v", err)
	}
	want := `{"characters":[{"name":"林夏","aliases":[]}]}`
	if got != want {
		t.Fatalf("extractJSONText() = %q, want %q", got, want)
	}
}

func TestExtractJSONTextHandlesBracesInJSONString(t *testing.T) {
	raw := "```json\n{\"characters\":[{\"name\":\"林夏\",\"role\":\"拿着{小夜灯}的租客\"}]}\n```"
	got, err := extractJSONText(raw)
	if err != nil {
		t.Fatalf("extractJSONText() error = %v", err)
	}
	want := `{"characters":[{"name":"林夏","role":"拿着{小夜灯}的租客"}]}`
	if got != want {
		t.Fatalf("extractJSONText() = %q, want %q", got, want)
	}
}

const characterCardJSON = `{"name":"林夏","aliases":["夏夏"],"role":"女主角","appearance":"短发","clothing":"白衬衫","physique":"纤细","personality":"冷静","props":"小夜灯","consistencyPrompt":"c","multiViewPrompt":"m","voiceLanguage":"中文","voiceAge":"青年","voiceTimbre":"清亮"}`

func TestValidatePromptTemplateResultCharacterRootShapes(t *testing.T) {
	valid := `{"characters":[` + characterCardJSON + `]}`
	if err := ValidatePromptTemplateResult(OperationCharacterExtract, map[string]interface{}{"text": valid}); err != nil {
		t.Fatalf("valid object rejected: %v", err)
	}
	invalid := []string{
		`[` + characterCardJSON + `]`,
		`[{"characters":[` + characterCardJSON + `]}]`,
		`{"characters":{"name":"x"}}`,
		`{"characters":[{"name":"x"}]}`,
		`[]`,
		`prefix ` + valid,
	}
	for _, text := range invalid {
		err := ValidatePromptTemplateResult(OperationCharacterExtract, map[string]interface{}{"text": text})
		if err == nil || !strings.Contains(err.Error(), "JSON") {
			t.Fatalf("invalid text %q accepted: %v", text, err)
		}
	}
}

func TestValidatePromptTemplateResultScopesCharacterRelaxation(t *testing.T) {
	for _, operation := range []string{OperationStoryboardPlan, OperationCharacterExtract} {
		for _, text := range []string{`[{"name":"x"}]`, "no JSON here"} {
			if err := ValidatePromptTemplateResult(operation, map[string]interface{}{"text": text}); err == nil {
				t.Fatalf("%s accepted invalid %q", operation, text)
			}
		}
	}
}
