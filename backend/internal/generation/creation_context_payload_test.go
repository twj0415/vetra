package generation

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"
)

const contextPNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII="

type contextResources struct {
	ResourcePort
	data []byte
}

func (r contextResources) Lookup(userID, resourceID string) (ResourceInfo, error) {
	if userID != "owner" || resourceID != "owned-logo" {
		return ResourceInfo{}, errors.New("resource unavailable")
	}
	return ResourceInfo{UserID: userID, ID: resourceID, Status: "ready", Kind: "image", MimeType: "image/png", Size: int64(len(r.data))}, nil
}

func (r contextResources) Open(userID, resourceID string) (ResourceInfo, io.ReadCloser, error) {
	info, err := r.Lookup(userID, resourceID)
	return info, io.NopCloser(bytes.NewReader(r.data)), err
}

func (r contextResources) LocalMode() bool { return true }

type contextImageWire struct {
	path, prompt string
	images       [][]byte
	calls        int
}

func (p *contextImageWire) Intercept(req *http.Request) (bool, []byte, string, error) {
	p.calls++
	p.path = req.URL.Path
	mediaType, params, err := mime.ParseMediaType(req.Header.Get("Content-Type"))
	if err != nil {
		return true, nil, "", err
	}
	if mediaType == "multipart/form-data" {
		reader := multipart.NewReader(req.Body, params["boundary"])
		for {
			part, nextErr := reader.NextPart()
			if nextErr == io.EOF {
				break
			}
			if nextErr != nil {
				return true, nil, "", nextErr
			}
			raw, readErr := io.ReadAll(part)
			if readErr != nil {
				return true, nil, "", readErr
			}
			if part.FormName() == "prompt" {
				p.prompt = string(raw)
			}
			if part.FormName() == "image" {
				p.images = append(p.images, raw)
			}
		}
	} else {
		var body struct {
			Prompt string          `json:"prompt"`
			Image  json.RawMessage `json:"image"`
		}
		if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
			return true, nil, "", err
		}
		p.prompt = body.Prompt
		var urls []string
		if err := json.Unmarshal(body.Image, &urls); err != nil {
			var single string
			if err := json.Unmarshal(body.Image, &single); err != nil {
				return true, nil, "", err
			}
			urls = []string{single}
		}
		for _, url := range urls {
			_, encoded, ok := strings.Cut(url, ",")
			if !ok {
				return true, nil, "", errors.New("missing inline reference")
			}
			raw, err := base64.StdEncoding.DecodeString(encoded)
			if err != nil {
				return true, nil, "", err
			}
			p.images = append(p.images, raw)
		}
	}
	return true, []byte(`{"data":[{"b64_json":"` + contextPNG + `"}]}`), "application/json", nil
}

func TestCreationContextOwnedReferenceReachesFinalImagePayload(t *testing.T) {
	raw, err := base64.StdEncoding.DecodeString(contextPNG)
	if err != nil {
		t.Fatal(err)
	}
	for _, model := range []string{"gpt-image-1", "dola-seedream-5-0-pro-260628"} {
		t.Run(model, func(t *testing.T) {
			port := &contextImageWire{}
			ctx := WithImageReplayProtocol(WithRuntime(context.Background(), Runtime{Resources: contextResources{data: raw}, Images: port}), ImageReplayProtocol)
			prompt := "Keep the turquoise vt logo and lime accent; change only the background to white."
			input := Input{Mode: "image", Prompt: prompt, Config: Config{Model: model, BaseURL: "https://example.test/v1", InterfaceType: "openai-image", Size: "1.5K"}, ReferenceImages: []Media{{ID: "owned-logo", StorageKey: "resource:owned-logo"}}}
			if err := HydrateMedia(ctx, "owner", &input, MediaHydrationPolicy{}); err != nil {
				t.Fatal(err)
			}
			if _, err := RunImageTask(ctx, input); err != nil {
				t.Fatal(err)
			}
			expectedPath := "/v1/images/edits"
			if strings.Contains(model, "seedream") {
				expectedPath = "/v1/images/generations"
			}
			if port.calls != 1 || port.path != expectedPath || !strings.Contains(port.prompt, prompt) || len(port.images) != 1 || !bytes.Equal(port.images[0], raw) {
				t.Fatalf("reference was lost or replaced: calls=%d path=%s prompt=%q images=%d", port.calls, port.path, port.prompt, len(port.images))
			}
		})
	}
}
