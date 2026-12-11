package generation

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"infinite-canvas/backend/internal/outbound"
)

func TestImageRequestsUseVTUserAgent(t *testing.T) {
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	for _, tc := range []struct {
		name      string
		userAgent string
		reference bool
	}{
		{name: "generation"},
		{name: "edit", reference: true},
		{name: "custom-generation", userAgent: "custom-agent"},
		{name: "custom-edit", userAgent: "custom-agent", reference: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			want := tc.userAgent
			if want == "" {
				want = "vt"
			}
			var got string
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				got = r.Header.Get("User-Agent")
				w.Header().Set("Content-Type", "application/json")
				_, _ = io.WriteString(w, `{"data":[{"b64_json":"YQ=="}]}`)
			}))
			t.Cleanup(server.Close)
			input := Input{Mode: "image", Prompt: "a red cube", Config: Config{
				BaseURL: server.URL, Model: "gpt-image-1", InterfaceType: "openai-image",
			}}
			if tc.userAgent != "" {
				input.Config.Headers = []outbound.OutboundHeader{{Name: "user-agent", Value: tc.userAgent}}
			}
			if tc.reference {
				input.ReferenceImages = []Media{{DataURL: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII="}}
			}
			if _, err := RunImageTask(context.Background(), input); err != nil {
				t.Fatal(err)
			}
			if got != want {
				t.Fatalf("User-Agent = %q, want %q", got, want)
			}
		})
	}
}
