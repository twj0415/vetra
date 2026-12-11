package generation

import (
	"context"
	"encoding/json"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"infinite-canvas/backend/internal/protocol"
)

type captureImagePort struct {
	calls             int
	path, contentType string
	body              map[string]any
	response          string
}

func (p *captureImagePort) Intercept(req *http.Request) (bool, []byte, string, error) {
	p.calls++
	p.path = req.URL.Path
	p.contentType, _, _ = mime.ParseMediaType(req.Header.Get("Content-Type"))
	if err := json.NewDecoder(req.Body).Decode(&p.body); err != nil {
		return true, nil, "", err
	}
	response := p.response
	if response == "" {
		response = `{"data":[{"b64_json":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII="}]}`
	}
	return true, []byte(response), "application/json", nil
}

func TestSeedreamInstalledProtocolUsesLayerJSONAndDefersDownloads(t *testing.T) {
	registry, _ := protocol.NewRegistry()
	manifest, err := os.ReadFile(filepath.Join("..", "..", "..", "plugin-packages", "openai-images", "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := registry.RegisterManifest(manifest); err != nil {
		t.Fatal(err)
	}
	port := &captureImagePort{response: `{"data":[{"url":"https://8.8.8.8/base.png"},{"url":"https://8.8.8.8/layer.png","name":"Plant","z_index":1,"bounding_box":{"absolute":[1,2,3,4]}}]}`}
	ctx := WithProtocolRegistry(seedreamTestContext(port), registry)
	input := Input{Mode: "image", Prompt: "split plant", Config: Config{Model: "dola-seedream-5-0-pro-260628", BaseURL: "https://example.test/v1", InterfaceType: "openai-image", SeedreamMode: "layers"}, ReferenceImages: []Media{{URL: "https://example.test/source.png"}}}
	result, err := RunImageTask(ctx, input)
	if err != nil {
		t.Fatal(err)
	}
	if port.calls != 1 || port.path != "/v1/images/generations" || port.contentType != "application/json" || port.body["layer_decomposition"] != true {
		t.Fatalf("wire=%#v", port)
	}
	images := result["images"].([]map[string]string)
	layers := result["imageLayers"].([]map[string]any)
	if len(images) != 2 || images[1]["url"] != "https://8.8.8.8/layer.png" || layers[1]["name"] != "Plant" || layers[1]["imageIndex"] != 1 {
		t.Fatalf("result=%#v", result)
	}
	registry.Unregister("openai-image")
	if _, err := RunImageTask(ctx, input); err == nil || port.calls != 1 {
		t.Fatal("missing plugin submitted a request")
	}
}

func TestSeedreamManagedReferencesUseOneJSONGeneration(t *testing.T) {
	port := &captureImagePort{}
	input := Input{Mode: "image", Prompt: "replace object <bbox>10 10 100 100</bbox>", Config: Config{Model: "dola-seedream-5-0-pro-260628", BaseURL: "https://images.example.com", APIKey: "synthetic", InterfaceType: "openai-image", Size: "1.5K", SeedreamOutputFormat: "png", SeedreamOptimize: "fast"}, ReferenceImages: []Media{{DataURL: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII="}}}
	result, err := RunImageTask(seedreamTestContext(port), input)
	if err != nil {
		t.Fatal(err)
	}
	if port.calls != 1 || port.path != "/v1/images/generations" || port.contentType != "application/json" || result["mode"] != "image" {
		t.Fatalf("wire=%#v result=%#v", port, result)
	}
	if port.body["image"] == nil || port.body["size"] != "1.5K" || port.body["output_format"] != "png" || port.body["watermark"] != false {
		t.Fatalf("body=%#v", port.body)
	}
	if _, exists := port.body["n"]; exists {
		t.Fatal("n must not be sent to Ark")
	}
}

func TestSeedreamGroupAndLayerOptionsStayInOneRequest(t *testing.T) {
	input := Input{Prompt: "three matching views", Config: Config{Model: "seedream-4-5-251128", Size: "4K", SeedreamMaxImages: "3"}}
	body, err := seedreamImageBody(input)
	if err != nil {
		t.Fatal(err)
	}
	if body["sequential_image_generation"] != "auto" || body["sequential_image_generation_options"].(map[string]any)["max_images"] != 3 {
		t.Fatalf("body=%#v", body)
	}
	input.Config.Model = "dola-seedream-5-0-flash-260915"
	input.Config.Size = "2K"
	input.Config.SeedreamMode = "layers"
	if _, err = seedreamImageBody(input); err == nil {
		t.Fatal("layers require a source image")
	}
	input.ReferenceImages = []Media{{URL: "https://example.test/source.png"}}
	body, err = seedreamImageBody(input)
	if err != nil {
		t.Fatal(err)
	}
	if body["layer_decomposition"] != true {
		t.Fatalf("body=%#v", body)
	}
	if _, exists := body["sequential_image_generation"]; exists {
		t.Fatal("Flash must not receive group generation")
	}
}

func TestSeedreamCustomGatewayKeepsConfiguredVersion(t *testing.T) {
	port := &captureImagePort{}
	input := Input{Mode: "image", Prompt: "a cup", Config: Config{Model: "seedream-4-0-250828", BaseURL: "http://127.0.0.1:33022/v1", APIKey: "synthetic", InterfaceType: "openai-image", Size: "1600x600"}}
	_, err := RunImageTask(seedreamTestContext(port), input)
	if err != nil {
		t.Fatal(err)
	}
	if port.path != "/v1/images/generations" || port.body["size"] != "1600x600" {
		t.Fatalf("wire=%#v", port)
	}
}

func seedreamTestContext(port *captureImagePort) context.Context {
	// The fixture owns POST responses; avoid negotiating replay over the network.
	return WithImageReplayProtocol(WithRuntime(context.Background(), Runtime{Images: port}), ImageReplayProtocol)
}

func TestSeedreamStreamKeepsDeliveredImagesAfterPartialFailure(t *testing.T) {
	data := []byte("data: {\"type\":\"image_generation.partial_succeeded\",\"image_index\":0,\"url\":\"https://example.test/0.png\",\"size\":\"2048x2048\"}\n\ndata: {\"type\":\"image_generation.partial_failed\",\"image_index\":1,\"error\":{\"message\":\"filtered\"}}\n\n")
	payload, err := readSeedreamImageEvents(data)
	if err != nil || len(payload.Data) != 1 {
		t.Fatalf("payload=%#v err=%v", payload, err)
	}
	if _, err = readSeedreamImageEvents([]byte("data: {\"type\":\"error\",\"error\":{\"message\":\"failed\"}}\n")); err == nil {
		t.Fatal("empty stream must fail")
	}
}
