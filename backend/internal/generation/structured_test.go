package generation

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"infinite-canvas/backend/internal/modelcatalog"
)

func TestRefusedToolParameterNeedsExplicitUpstreamEvidence(t *testing.T) {
	parameter := "tools[0].function.strict"
	cases := []struct {
		name     string
		err      error
		accepted bool
	}{
		{"exact parameter and code", HTTPError{StatusCode: 400, Body: ""}, true},
		{"leaf parameter and code", HTTPError{StatusCode: 400, Body: ""}, true},
		{"uppercase code", HTTPError{StatusCode: 400, Body: ""}, true},
		{"exact message", HTTPError{StatusCode: 422, Body: ""}, true},
		{"schema rejection", HTTPError{StatusCode: 400, Body: ""}, false},
		{"contradictory schema message", HTTPError{StatusCode: 400, Body: ""}, false},
		{"other parameter", HTTPError{StatusCode: 400, Body: ""}, false},
		{"unstructured message", HTTPError{StatusCode: 400, Body: ""}, false},
		{"not HTTP", errors.New("unsupported strict parameter"), false},
		{"server error", HTTPError{StatusCode: 500, Body: ""}, false},
	}
	bodies := []string{
		`{"error":{"code":"unsupported_parameter","param":"tools[0].function.strict"}}`,
		`{"error":{"code":"unsupported_parameter","param":"strict"}}`,
		`{"error":{"code":"UNSUPPORTED_PARAMETER","param":"strict"}}`,
		`{"error":{"message":"Unknown parameter: 'tools[0].function.strict'"}}`,
		`{"error":{"code":"invalid_schema","param":"tools[0].function.strict"}}`,
		`{"error":{"code":"unsupported_parameter","param":"strict","message":"invalid schema"}}`,
		`{"error":{"code":"unsupported_parameter","param":"tools[0].function.parameters"}}`,
		`{"error":{"message":"Invalid schema at tools[0].function.strict"}}`,
		"",
		`{"error":{"code":"unsupported_parameter","param":"tools[0].function.strict"}}`,
	}
	for i := range cases {
		cases[i].err = patchHTTPBody(cases[i].err, bodies[i])
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := refusedToolParameter(tc.err, parameter); got != tc.accepted {
				t.Fatalf("got %t, want %t", got, tc.accepted)
			}
		})
	}
}

func patchHTTPBody(err error, body string) error {
	if failure, ok := err.(HTTPError); ok {
		failure.Body = body
		return failure
	}
	return err
}

func TestModelToolRequestRetriesOnlyActualRejectedStrictField(t *testing.T) {
	tools := []interface{}{
		map[string]any{"type": "function", "function": map[string]any{"name": "first", "strict": true}},
		map[string]any{"type": "function", "function": map[string]any{"name": "second", "strict": true}},
	}
	body := map[string]any{"tools": tools}
	input := Input{}
	var attempts []string
	result, err := modelToolRequest(context.Background(), input, body, "chat-completion", func(ctx context.Context, request map[string]any) (map[string]any, error) {
		requestTools := request["tools"].([]interface{})
		first := requestTools[0].(map[string]any)["function"].(map[string]any)
		second := requestTools[1].(map[string]any)["function"].(map[string]any)
		attempts = append(attempts, fmt.Sprint(first["strict"], "/", second["strict"]))
		if len(attempts) == 1 {
			return nil, HTTPError{StatusCode: 400, Body: `{"error":{"code":"unsupported_parameter","param":"tools[1].function.strict"}}`}
		}
		return map[string]any{"ok": true}, nil
	})
	if err != nil || result["ok"] != true || len(attempts) != 2 || attempts[0] != "true/true" || attempts[1] != "<nil>/<nil>" {
		t.Fatalf("result = %#v, attempts = %#v, err = %v", result, attempts, err)
	}
	for _, item := range tools {
		if item.(map[string]any)["function"].(map[string]any)["strict"] != true {
			t.Fatal("canonical tool was mutated")
		}
	}
}

func TestModelToolRequestDoesNotReplaySchemaFailureOrExplicitCompatible(t *testing.T) {
	tool := map[string]any{"type": "function", "function": map[string]any{"name": "result", "strict": true}}
	for _, scenario := range []struct {
		name string
		mode string
		body string
	}{
		{"schema rejection", "strict", `{"error":{"code":"invalid_schema","param":"tools[0].function.strict"}}`},
		{"configured compatible", "compatible", `{"error":{"code":"unsupported_parameter","param":"tools[0].function.strict"}}`},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			calls := 0
			input := Input{Config: Config{CapabilityConfig: &modelcatalog.ModelCapabilityConfig{Text: &modelcatalog.TextCapabilityConfig{ToolParameterMode: scenario.mode}}}}
			_, err := modelToolRequest(context.Background(), input, map[string]any{"tools": []interface{}{tool}}, "chat-completion", func(_ context.Context, request map[string]any) (map[string]any, error) {
				calls++
				definition := request["tools"].([]interface{})[0].(map[string]any)["function"].(map[string]any)
				if scenario.mode == "compatible" {
					if _, exists := definition["strict"]; exists {
						t.Fatal("compatible sent strict")
					}
				}
				return nil, HTTPError{StatusCode: 400, Body: scenario.body}
			})
			if err == nil || calls != 1 || tool["function"].(map[string]any)["strict"] != true {
				t.Fatalf("calls = %d, err = %v, tool = %#v", calls, err, tool)
			}
		})
	}
}

func TestUnknownDeclarativeWireRefusesUnverifiedStrictTool(t *testing.T) {
	input := Input{Config: Config{InterfaceType: "custom-gemini"}, AgentRequests: &AgentToolRequests{Canonical: &CanonicalAgentRequest{
		Tools: []map[string]any{{"function": map[string]any{"name": "result", "strict": true}}},
	}}}
	if err := guardUnknownWireStrictTool(input); err == nil {
		t.Fatal("unknown wire accepted strict tool")
	}
	input.Config.CapabilityConfig = &modelcatalog.ModelCapabilityConfig{Text: &modelcatalog.TextCapabilityConfig{ToolParameterMode: "compatible"}}
	if err := guardUnknownWireStrictTool(input); err != nil {
		t.Fatalf("explicit compatible rejected: %v", err)
	}
}

func TestCompatibleCanonicalAgentRequestPreservesSource(t *testing.T) {
	source := &CanonicalAgentRequest{Tools: []map[string]any{{"type": "function", "function": map[string]any{"name": "result", "strict": true, "parameters": map[string]any{"type": "object"}}}}}
	compatible := compatibleCanonicalAgentRequest(source)
	definition := compatible.Tools[0]["function"].(map[string]any)
	if _, present := definition["strict"]; present {
		t.Fatal("unknown wire compatible request retained strict")
	}
	if _, present := source.Tools[0]["function"].(map[string]any)["strict"]; !present {
		t.Fatal("source request mutated")
	}
	if definition["parameters"].(map[string]any)["type"] != "object" {
		t.Fatal("tool parameters lost")
	}
}
