package generation

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/gif"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/protocol"
)

func twoFrameGIF(t *testing.T) []byte {
	t.Helper()
	animation := &gif.GIF{}
	for frame := 0; frame < 2; frame++ {
		picture := image.NewPaletted(image.Rect(0, 0, 4, 4), color.Palette{color.Black, color.White})
		picture.SetColorIndex(frame, frame, 1)
		animation.Image = append(animation.Image, picture)
		animation.Delay = append(animation.Delay, 12)
	}
	var encoded bytes.Buffer
	if err := gif.EncodeAll(&encoded, animation); err != nil {
		t.Fatal(err)
	}
	return encoded.Bytes()
}

func openAIImagesRegistry(t *testing.T) *protocol.Registry {
	t.Helper()
	registry, _ := protocol.NewRegistry()
	manifest, err := os.ReadFile(filepath.Join("..", "..", "..", "plugin-packages", "openai-images", "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := registry.RegisterManifest(manifest); err != nil {
		t.Fatal(err)
	}
	return registry
}

func gifImageInput() Input {
	return Input{Mode: "image", Prompt: "a lantern sways, then returns to its starting position", Config: Config{
		Model: "gpt-image-2.6-flare", BaseURL: "https://example.test/v1", InterfaceType: "openai-image", Size: "auto", Count: "1",
		AudioFormat: "mp3", ImageOutputFormat: "gif", GIFFrameCount: "4", GIFFrameDurationMs: "120",
	}}
}

func TestProtocolRequestCarriesImageOutputOnlyForImages(t *testing.T) {
	static := gifImageInput()
	static.Config.ImageOutputFormat, static.Config.GIFFrameCount, static.Config.GIFFrameDurationMs = "", "", ""
	request := ProtocolRequestFromInput(static)
	// 图片任务的 output.format 不能沿用默认的音频格式 mp3。
	if request.Output.Format != "" || request.Output.FrameCount != 0 || request.Output.FrameDurationMs != 0 {
		t.Fatalf("static image output = %#v", request.Output)
	}

	animated := ProtocolRequestFromInput(gifImageInput())
	if animated.Output.Format != "gif" || animated.Output.FrameCount != 4 || animated.Output.FrameDurationMs != 120 {
		t.Fatalf("gif image output = %#v", animated.Output)
	}

	transparent := static
	transparent.Config.TransparentBackground = "true"
	if got := ProtocolRequestFromInput(transparent).Extra["transparentBackground"]; got != "true" {
		t.Fatalf("transparent extra = %#v", got)
	}
	transparent.ImageCapability = &ImageCapabilityConfig{}
	if _, sent := ProtocolRequestFromInput(transparent).Extra["transparentBackground"]; sent {
		t.Fatal("transparent background was sent for a model that does not support it")
	}

	audio := Input{Mode: "audio", Config: Config{AudioFormat: "wav"}}
	if got := ProtocolRequestFromInput(audio).Output.Format; got != "wav" {
		t.Fatalf("audio output format = %q", got)
	}
}

func TestOpenAIImagesGIFThroughInstalledPlugin(t *testing.T) {
	encoded := base64.StdEncoding.EncodeToString(twoFrameGIF(t))
	for _, tc := range []struct{ name, response string }{
		{"declared gif", `{"created":1,"output_format":"gif","data":[{"b64_json":"` + encoded + `"}]}`},
		// 网关不回 output_format 时，宿主按文件头把结果校正为 GIF。
		{"undeclared gif", `{"created":1,"data":[{"b64_json":"` + encoded + `"}]}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			port := &captureImagePort{response: tc.response}
			result, err := RunImageTask(WithProtocolRegistry(seedreamTestContext(port), openAIImagesRegistry(t)), gifImageInput())
			if err != nil {
				t.Fatal(err)
			}
			if port.calls != 1 || port.path != "/v1/images/generations" || port.body["output_format"] != "gif" || port.body["frame_count"] != float64(4) || port.body["frame_duration_ms"] != float64(120) {
				t.Fatalf("wire = path:%q body:%#v", port.path, port.body)
			}
			if _, sent := port.body["size"]; sent {
				t.Fatalf("gif request must leave the frame size to the upstream: %#v", port.body)
			}
			images, _ := result["images"].([]interface{})
			if len(images) != 1 {
				t.Fatalf("result = %#v", result)
			}
			item, _ := images[0].(map[string]interface{})
			dataURL, _ := item["dataUrl"].(string)
			if item["mimeType"] != "image/gif" || !strings.HasPrefix(dataURL, "data:image/gif;base64,") {
				t.Fatalf("image = mimeType:%v dataUrl:%.40q", item["mimeType"], dataURL)
			}
		})
	}
}

func TestBuiltinOpenAIImagePathRejectsGIF(t *testing.T) {
	port := &captureImagePort{}
	empty, _ := protocol.NewRegistry()
	_, err := RunImageTask(WithProtocolRegistry(seedreamTestContext(port), empty), gifImageInput())
	if err == nil || !strings.Contains(err.Error(), "OpenAI Images 协议插件") || port.calls != 0 {
		t.Fatalf("err=%v calls=%d", err, port.calls)
	}
}

func TestConfigAcceptsNumericGIFFrames(t *testing.T) {
	var config Config
	if err := json.Unmarshal([]byte(`{"imageOutputFormat":"gif","gifFrameCount":4,"gifFrameDurationMs":"120"}`), &config); err != nil {
		t.Fatal(err)
	}
	if config.ImageOutputFormat != "gif" || config.GIFFrameCount != "4" || config.GIFFrameDurationMs != "120" {
		t.Fatalf("config = %#v", config)
	}
	if err := json.Unmarshal([]byte(`{"gifFrameCount":true}`), &config); err == nil {
		t.Fatal("boolean frame count was accepted")
	}
}

func TestSniffedImageMIMETypeKeepsUnknownFormats(t *testing.T) {
	if got := SniffedImageMIMEType("image/png", twoFrameGIF(t)); got != "image/gif" {
		t.Fatalf("gif labeled png = %q", got)
	}
	if got := SniffedImageMIMEType("image/svg+xml", []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`)); got != "image/svg+xml" {
		t.Fatalf("svg = %q", got)
	}
}
