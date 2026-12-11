package protocol

import (
	"context"
	"reflect"
	"strings"
	"testing"
)

func Test302QwenLayeredRequestContract(t *testing.T) {
	adapter := officialPackageAdapter(t, "302-qwen-image-layered.vetra-plugin", "302-qwen-image-layered")
	metadata := adapter.Metadata()
	if metadata.RequiresPublicMediaURLs || metadata.MediaTransport["image"] != "inline" {
		t.Fatalf("source image transport = %#v", metadata)
	}
	request := GenerationRequest{
		Model: "qwen-image-layered", ImageCount: 9,
		Images: []MediaReference{{URL: "https://cdn.example/source.png", DataURL: "data:image/png;base64,QUJD"}},
	}
	create, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request})
	if err != nil {
		t.Fatal(err)
	}
	if create.Method != "POST" || create.Path != "/302/submit/qwen-image-layered" || !create.OriginPath || create.ContentType != "application/json" {
		t.Fatalf("create = %#v", create)
	}
	if create.Auth.Type != "bearer" || create.Auth.Field != "apiKey" || create.Auth.Prefix != "" {
		t.Fatalf("auth = %#v", create.Auth)
	}
	want := map[string]any{"image_url": "data:image/png;base64,QUJD", "prompt": "", "num_layers": float64(4), "enable_safety_checker": true, "output_format": "png"}
	if body := manifestTestBody(t, create); !reflect.DeepEqual(body, want) {
		t.Fatalf("body = %#v, want %#v", body, want)
	}
	request.Prompt = "separate foreground"
	request.ProviderOptions = map[string]map[string]any{"302-qwen-image-layered": {"num_layers": 6, "enable_safety_checker": false, "output_format": "jpeg"}}
	create, err = adapter.BuildCreate(context.Background(), RequestContext{Request: request})
	if err != nil {
		t.Fatal(err)
	}
	want["prompt"], want["num_layers"], want["enable_safety_checker"] = request.Prompt, float64(6), false
	if body := manifestTestBody(t, create); !reflect.DeepEqual(body, want) {
		t.Fatalf("custom body = %#v, want %#v", body, want)
	}
	pollContext := PollContext{TaskID: "request/with?reserved&chars", Model: request.Model, Request: request}
	poll, err := adapter.BuildPoll(context.Background(), pollContext)
	if err != nil {
		t.Fatal(err)
	}
	if poll.Method != "GET" || poll.Path != "/302/submit/qwen-image-layered" || !poll.OriginPath || !reflect.DeepEqual(poll.Query["request_id"], []string{pollContext.TaskID}) || poll.Auth != create.Auth {
		t.Fatalf("poll = %#v", poll)
	}
	if _, err := adapter.BuildCancel(context.Background(), pollContext); err == nil {
		t.Fatal("undocumented remote cancellation must not be available")
	}
	if capability, ok := adapter.(ResultCapability); ok && capability.ResultAvailable() {
		t.Fatal("query already returns layers; no separate result endpoint is documented")
	}
}

func Test302QwenLayeredAcceptsInlineImages(t *testing.T) {
	adapter := officialPackageAdapter(t, "302-qwen-image-layered.vetra-plugin", "302-qwen-image-layered")
	for _, source := range []string{
		"data:image/png;base64,QUJD",
		"data:image/jpeg;base64,QUJD",
		"data:image/webp;base64,QUJD",
		"  data:image/png;base64,QUJD  ",
	} {
		t.Run(source, func(t *testing.T) {
			create, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
				Model: "qwen-image-layered", Images: []MediaReference{{DataURL: source}},
			}})
			if err != nil {
				t.Fatal(err)
			}
			if got := manifestTestBody(t, create)["image_url"]; got != strings.TrimSpace(source) {
				t.Fatalf("image_url = %#v, want %q", got, strings.TrimSpace(source))
			}
		})
	}
}

func Test302QwenLayeredRejectsInvalidInputs(t *testing.T) {
	adapter := officialPackageAdapter(t, "302-qwen-image-layered.vetra-plugin", "302-qwen-image-layered")
	tests := []struct {
		name    string
		model   string
		images  []MediaReference
		options map[string]any
	}{
		{name: "wrong model", model: "qwen-image"},
		{name: "missing source"},
		{name: "two sources", images: []MediaReference{{DataURL: "data:image/png;base64,QUJD"}, {DataURL: "data:image/png;base64,QUJD"}}},
		{name: "URL only", images: []MediaReference{{URL: "https://cdn.example/source.png"}}},
		{name: "non-image data", images: []MediaReference{{DataURL: "data:text/plain;base64,QUJD"}}},
		{name: "empty image data", images: []MediaReference{{DataURL: "data:image/png;base64,"}}},
		{name: "non-base64 image data", images: []MediaReference{{DataURL: "data:image/png,QUJD"}}},
		{name: "URL in data field", images: []MediaReference{{DataURL: "https://cdn.example/source.png"}}},
		{name: "blob source", images: []MediaReference{{URL: "blob:local"}}},
		{name: "data URL source", images: []MediaReference{{URL: "data:image/png;base64,QUJD"}}},
		{name: "zero layers", options: map[string]any{"num_layers": 0}},
		{name: "negative layers", options: map[string]any{"num_layers": -1}},
		{name: "fractional layers", options: map[string]any{"num_layers": 2.5}},
		{name: "string layers", options: map[string]any{"num_layers": "4"}},
		{name: "string safety flag", options: map[string]any{"enable_safety_checker": "false"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			model := tt.model
			if model == "" {
				model = "qwen-image-layered"
			}
			images := tt.images
			if tt.options != nil || tt.model != "" {
				images = []MediaReference{{DataURL: "data:image/png;base64,QUJD"}}
			}
			_, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
				Model: model, Images: images, ProviderOptions: map[string]map[string]any{"302-qwen-image-layered": tt.options},
			}})
			if err == nil {
				t.Fatal("invalid source or parameters accepted")
			}
		})
	}
}

func Test302QwenLayeredParsesQueueAndLayers(t *testing.T) {
	adapter := officialPackageAdapter(t, "302-qwen-image-layered.vetra-plugin", "302-qwen-image-layered")
	created, err := adapter.ParseCreate(context.Background(), []byte(`{"request_id":"req-1","status":"IN_QUEUE","queue_position":0,"logs":null,"metrics":{}}`))
	if err != nil || created.TaskID != "req-1" || created.Status != StatusPending || created.Result != nil {
		t.Fatalf("create response = %#v, err = %v", created, err)
	}
	for _, tt := range []struct {
		body    string
		status  Status
		message string
	}{
		{body: `{"status":"IN_QUEUE"}`, status: StatusPending},
		{body: `{"status":"IN_PROGRESS"}`, status: StatusProcessing},
		{body: `{"status":"COMPLETED"}`, status: StatusProcessing},
		{body: `{"status":"COMPLETED","error":"upstream failed"}`, status: StatusFailed, message: "upstream failed"},
		{body: `{"code":500,"message":"query failed"}`, status: StatusFailed, message: "query failed"},
		{body: `{"status":"FAILED","error":{"message":"model failed"}}`, status: StatusFailed, message: "model failed"},
	} {
		result, err := adapter.ParsePoll(context.Background(), PollContext{TaskID: "req-1"}, []byte(tt.body))
		if err != nil || result.TaskID != "req-1" || result.Status != tt.status || result.Result != nil || result.Message != tt.message {
			t.Fatalf("poll %s = %#v, err = %v", tt.body, result, err)
		}
	}
	result, err := adapter.ParsePoll(context.Background(), PollContext{TaskID: "req-1"}, []byte(`{
		"images":[
			{"url":"https://file.302.ai/layer-0.png","content_type":"image/png","width":640,"height":640},
			{"url":"https://v3b.fal.media/layer-1.png","content_type":"image/png","width":640,"height":640}
		],"seed":1008290564,"has_nsfw_concepts":[false,false]
	}`))
	if err != nil || result.Status != StatusSucceeded || result.TaskID != "req-1" || result.Result == nil || len(result.Result.Images) != 2 {
		t.Fatalf("layer result = %#v, err = %v", result, err)
	}
	for i, wantURL := range []string{"https://file.302.ai/layer-0.png", "https://v3b.fal.media/layer-1.png"} {
		image := result.Result.Images[i]
		if image.URL != wantURL || image.Order != i || image.MIMEType != "image/png" || image.Kind != "image" || !image.Ephemeral {
			t.Fatalf("layer %d = %#v", i, image)
		}
	}
}
