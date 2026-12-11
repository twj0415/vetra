package contextcontract

import (
	"maps"
	"testing"
)

func TestGenerationContextOptionsKeepGIFSettings(t *testing.T) {
	got := Options(map[string]any{"size": "auto", "imageOutputFormat": "gif", "gifFrameCount": "6", "gifFrameDurationMs": "200"})
	want := map[string]string{"size": "auto", "imageOutputFormat": "gif", "gifFrameCount": "6", "gifFrameDurationMs": "200"}
	if !maps.Equal(got, want) {
		t.Fatalf("options = %#v", got)
	}
	for _, key := range []string{"imageOutputFormat", "gifFrameCount", "gifFrameDurationMs"} {
		if !IsAllowedOption(key) {
			t.Fatalf("%s is not an allowed preparation option", key)
		}
	}
}
