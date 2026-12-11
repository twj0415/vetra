package modelcatalog

import (
	"strings"
	"testing"
)

func TestAnimatedGIFDefaultsFollowProtocolAndModel(t *testing.T) {
	if profile := DefaultImageCapabilityConfig("openai-image", "gpt-image-2.6"); profile.AnimatedGIF == nil || !profile.AnimatedGIF.Supported {
		t.Fatalf("gpt-image-2.6 default = %#v", profile.AnimatedGIF)
	}
	if profile := DefaultImageCapabilityConfig("openai-image", "gpt-image-2.5-flare"); profile.AnimatedGIF != nil {
		t.Fatalf("gpt-image-2.5 must not inherit GIF: %#v", profile.AnimatedGIF)
	}
	// 未配置的旧能力档案按模型名推断；显式配置优先。
	if !ImageAnimatedGIFSupported(&ImageCapabilityConfig{}, "openai-image", "relay/GPT-Image-2.6-Sunburst") {
		t.Fatal("legacy profile for a 2.6 model should allow GIF")
	}
	if ImageAnimatedGIFSupported(&ImageCapabilityConfig{AnimatedGIF: &ParameterSupport{}}, "openai-image", "gpt-image-2.6") {
		t.Fatal("explicitly disabled GIF was enabled")
	}
	if !ImageAnimatedGIFSupported(&ImageCapabilityConfig{AnimatedGIF: &ParameterSupport{Supported: true}}, "openai-image", "relay-gif") {
		t.Fatal("explicitly enabled GIF was ignored")
	}
	if ImageAnimatedGIFSupported(&ImageCapabilityConfig{AnimatedGIF: &ParameterSupport{Supported: true}}, "grok-image", "gpt-image-2.6") {
		t.Fatal("GIF must stay limited to the OpenAI Images protocol")
	}
}

func TestValidateImageTaskGIFRules(t *testing.T) {
	gifInput := func(edit func(*TaskInput)) TaskInput {
		input := TaskInput{Mode: "image", Prompt: "a cat waves", Config: TaskConfig{
			InterfaceType: "openai-image", Model: "gpt-image-2.6", Size: "auto", Count: "1",
			ImageOutputFormat: "gif", GIFFrameCount: "4", GIFFrameDurationMs: "120",
		}}
		if edit != nil {
			edit(&input)
		}
		return input
	}
	profile := DefaultImageCapabilityConfig("openai-image", "gpt-image-2.6")
	if err := ValidateImageTask(profile, gifInput(nil)); err != nil {
		t.Fatalf("valid gif rejected: %v", err)
	}
	if err := ValidateImageTask(profile, gifInput(func(input *TaskInput) { input.Config.GIFFrameCount, input.Config.GIFFrameDurationMs = "", "" })); err != nil {
		t.Fatalf("gif with upstream frame defaults rejected: %v", err)
	}
	for _, tc := range []struct {
		name string
		edit func(*TaskInput)
		want string
	}{
		{"explicit size", func(input *TaskInput) { input.Config.Size = "1024x1024" }, "自动"},
		{"transparent", func(input *TaskInput) { input.Config.TransparentBackground = "true" }, "透明背景"},
		{"mask", func(input *TaskInput) { input.Mask = &MediaRef{} }, "蒙版"},
		{"too many frames", func(input *TaskInput) { input.Config.GIFFrameCount = "17" }, "帧数"},
		{"frame too short", func(input *TaskInput) { input.Config.GIFFrameDurationMs = "10" }, "每帧时长"},
		{"unknown format", func(input *TaskInput) { input.Config.ImageOutputFormat = "webp" }, "PNG 或动图 GIF"},
		{"frames without gif", func(input *TaskInput) { input.Config.ImageOutputFormat = "" }, "只用于动图"},
		{"unsupported model", func(input *TaskInput) { input.Config.Model = "gpt-image-2.5-flare" }, "不支持动图"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			candidate := gifInput(tc.edit)
			current := profile
			if candidate.Config.Model != "gpt-image-2.6" {
				current = DefaultImageCapabilityConfig("openai-image", candidate.Config.Model)
			}
			err := ValidateImageTask(current, candidate)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("err = %v, want %q", err, tc.want)
			}
		})
	}
}
