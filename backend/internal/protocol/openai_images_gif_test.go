package protocol

import (
	"context"
	"testing"
)

func TestOpenAIImagesSendsFrameOptionsOnlyForGIF(t *testing.T) {
	adapter := officialPackageAdapter(t, "openai-images.vetra-plugin", "openai-image")
	build := func(request GenerationRequest) map[string]any {
		t.Helper()
		request.Model, request.Prompt = "gpt-image-2.6-flare", "a lantern sways, smooth loop"
		spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request})
		if err != nil {
			t.Fatal(err)
		}
		return manifestTestBody(t, spec)
	}

	animated := build(GenerationRequest{Output: OutputOptions{Format: "gif", FrameCount: 4, FrameDurationMs: 120}})
	if animated["output_format"] != "gif" || animated["frame_count"] != float64(4) || animated["frame_duration_ms"] != float64(120) {
		t.Fatalf("gif body = %#v", animated)
	}
	if _, sent := animated["size"]; sent {
		t.Fatalf("gif without size must let the upstream choose the frame size: %#v", animated)
	}

	defaults := build(GenerationRequest{Output: OutputOptions{Format: "gif"}})
	if defaults["output_format"] != "gif" {
		t.Fatalf("gif default body = %#v", defaults)
	}
	for _, key := range []string{"frame_count", "frame_duration_ms"} {
		if _, sent := defaults[key]; sent {
			t.Fatalf("unset %s must use the upstream default: %#v", key, defaults)
		}
	}

	// 静态格式即使带着残留帧参数也不能发送，OpenAI 会拒绝。
	static := build(GenerationRequest{Output: OutputOptions{FrameCount: 4, FrameDurationMs: 120}})
	if static["output_format"] != "png" {
		t.Fatalf("static body = %#v", static)
	}
	for _, key := range []string{"frame_count", "frame_duration_ms"} {
		if _, sent := static[key]; sent {
			t.Fatalf("static request sent %s: %#v", key, static)
		}
	}

	override := build(GenerationRequest{Output: OutputOptions{Format: "gif", FrameCount: 4}, ProviderOptions: map[string]map[string]any{"openai-image": {"output_format": "webp"}}})
	if _, sent := override["frame_count"]; override["output_format"] != "webp" || sent {
		t.Fatalf("provider override body = %#v", override)
	}

	transparent := build(GenerationRequest{Extra: map[string]any{"transparentBackground": "true"}})
	if transparent["background"] != "transparent" {
		t.Fatalf("transparent body = %#v", transparent)
	}
}

func TestOpenAIImagesEditCarriesGIFFields(t *testing.T) {
	adapter := officialPackageAdapter(t, "openai-images.vetra-plugin", "openai-image")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Model: "gpt-image-2.6-sunburst", Prompt: "make the cat wave",
		Images: []MediaReference{{DataURL: "data:image/png;base64,b25l", MIMEType: "image/png", Role: "edit_source"}},
		Output: OutputOptions{Format: "gif", FrameCount: 6, FrameDurationMs: 200},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if spec.Path != "/v1/images/edits" || spec.ContentType != "multipart/form-data" {
		t.Fatalf("edit request = path:%q contentType:%q", spec.Path, spec.ContentType)
	}
	body := manifestTestBody(t, spec)
	if body["output_format"] != "gif" || body["frame_count"] != float64(6) || body["frame_duration_ms"] != float64(200) {
		t.Fatalf("edit body = %#v", body)
	}
}

func TestOpenAIImagesLabelsBase64ByOutputFormat(t *testing.T) {
	adapter := officialPackageAdapter(t, "openai-images.vetra-plugin", "openai-image")
	for _, tc := range []struct{ name, payload, want string }{
		{"top-level gif", `{"output_format":"gif","data":[{"b64_json":"R0lGODlh"}]}`, "data:image/gif;base64,R0lGODlh"},
		{"item format wins", `{"output_format":"png","data":[{"b64_json":"aW1hZ2U=","output_format":"jpeg"}]}`, "data:image/jpeg;base64,aW1hZ2U="},
		{"missing format stays png", `{"data":[{"b64_json":"aW1hZ2U="}]}`, "data:image/png;base64,aW1hZ2U="},
	} {
		t.Run(tc.name, func(t *testing.T) {
			result, err := adapter.ParseCreate(context.Background(), []byte(tc.payload))
			if err != nil {
				t.Fatal(err)
			}
			if result.Result == nil || len(result.Result.Images) != 1 || result.Result.Images[0].URL != "" || result.Result.Images[0].DataURL != tc.want {
				t.Fatalf("images = %#v", result.Result)
			}
		})
	}
}
