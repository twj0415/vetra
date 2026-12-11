package platform

import (
	"strings"
	"testing"
)

func TestAPICallPayloadRedactsEmbeddedErrorCredentials(t *testing.T) {
	for _, raw := range []string{
		`{"error":{"message":"Upstream request failed api_key=PRIVATE https://user:PRIVATE@example.com/path?token=PRIVATE"}}`,
		`Upstream request failed Authorization: Bearer PRIVATE`,
		`failed https://user:PRIVATE@example.com/path?key=PRIVATE`,
		`{"cookie":"PRIVATE","refresh_token":"PRIVATE","token":"PRIVATE","input_tokens":5}`,
	} {
		result := SanitizeAPICallPayload([]byte(raw), "text/plain")
		if strings.Contains(result, "PRIVATE") {
			t.Fatalf("credential leaked: %s", result)
		}
	}
}

func TestAPICallPayloadRetainsErrorAndRequestParameters(t *testing.T) {
	result := SanitizeAPICallPayload([]byte(`{"error":{"message":"Upstream request failed"},"size":"1536x1024","prompt":"a cat","input_tokens":5}`), "application/json")
	for _, want := range []string{"Upstream request failed", "1536x1024", "a cat", "input_tokens"} {
		if !strings.Contains(result, want) {
			t.Fatalf("lost %s: %s", want, result)
		}
	}
}
