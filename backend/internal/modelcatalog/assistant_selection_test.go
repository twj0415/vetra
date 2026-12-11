package modelcatalog

import (
	"encoding/json"
	"testing"

	"infinite-canvas/backend/internal/assistant"
)

func TestAssistantToolParameterModeRoundTrip(t *testing.T) {
	for _, mode := range []string{"", "strict", "compatible", "automatic"} {
		t.Run(mode, func(t *testing.T) {
			config := AssistantConfigSnapshot{Channels: []AssistantChannel{{ID: "custom", Enabled: true, APIKey: "synthetic", BaseURL: "https://example.com/v1", Models: []string{"text-model"}, ModelAliases: map[string]string{"alias": "text-model"}, ModelProfiles: []AssistantModelProfile{{Model: "text-model", Capability: "text", Protocol: "chat-completion", CapabilityConfig: &ModelCapabilityConfig{Text: &TextCapabilityConfig{ToolParameterMode: mode}}}}}}}
			encoded, err := json.Marshal(config)
			if err != nil {
				t.Fatal(err)
			}
			var restored AssistantConfigSnapshot
			if err := json.Unmarshal(encoded, &restored); err != nil {
				t.Fatal(err)
			}
			provider, reason := ResolveAssistantChannelModel(restored, "custom::alias")
			if mode == "automatic" {
				if reason != assistant.ReasonToolParameterModeInvalid || provider.APIKey != "" {
					t.Fatalf("invalid mode accepted: %q", reason)
				}
				return
			}
			want := mode
			if want == "" {
				want = "strict"
			}
			if reason != "" || provider.EffectiveToolParameterMode() != want {
				t.Fatalf("mode=%q reason=%q", provider.EffectiveToolParameterMode(), reason)
			}
			if restored.Channels[0].ModelProfiles[0].CapabilityConfig.Text.ToolParameterMode != mode {
				t.Fatal("stored policy changed")
			}
		})
	}
}

func TestModelsOnlyDefaultTextSelectionBoundaries(t *testing.T) {
	for _, tc := range []struct {
		name     string
		change   func(*AssistantConfigSnapshot)
		protocol string
		reason   string
	}{
		{name: "openai", protocol: "chat-completion"},
		{name: "claude", change: func(s *AssistantConfigSnapshot) { s.Channels[0].APIFormat = "claude" }, protocol: "claude-api"},
		{name: "channel protocol", change: func(s *AssistantConfigSnapshot) { s.Channels[0].InterfaceType = "openai-response" }, protocol: "responses"},
		{name: "unsupported format", change: func(s *AssistantConfigSnapshot) { s.Channels[0].APIFormat = "gemini" }, reason: AssistantReasonProtocolUnsupported},
		{name: "unsupported channel protocol", change: func(s *AssistantConfigSnapshot) { s.Channels[0].InterfaceType = "openai-image" }, reason: AssistantReasonProtocolUnsupported},
		{name: "disabled", change: func(s *AssistantConfigSnapshot) { s.Channels[0].Enabled = false }, reason: AssistantReasonModelNotConfigured},
		{name: "missing key", change: func(s *AssistantConfigSnapshot) { s.Channels[0].APIKey = "" }, reason: AssistantReasonCredentialMissing},
		{name: "unlisted model", change: func(s *AssistantConfigSnapshot) { s.Channels[0].Models = []string{"other"} }, reason: AssistantReasonModelNotConfigured},
		{name: "system channel", change: func(s *AssistantConfigSnapshot) { s.Channels[0].Scope = "system" }, reason: AssistantReasonModelNotConfigured},
		{name: "explicit unclassified selection", change: func(s *AssistantConfigSnapshot) { s.AssistantModel = "custom::other" }, reason: AssistantReasonModelNotConfigured},
		{name: "explicit image capability", change: func(s *AssistantConfigSnapshot) {
			s.Channels[0].ModelProfiles = []AssistantModelProfile{{Model: "local-text", Capability: "image", Protocol: "openai-image"}}
		}, reason: AssistantReasonModelNotConfigured},
		{name: "explicit unsupported protocol", change: func(s *AssistantConfigSnapshot) {
			s.Channels[0].ModelProfiles = []AssistantModelProfile{{Model: "local-text", Capability: "text", Protocol: "unsupported"}}
		}, reason: AssistantReasonProtocolUnsupported},
		{name: "explicit supported profile wins", change: func(s *AssistantConfigSnapshot) {
			s.Channels[0].ModelProfiles = []AssistantModelProfile{{Model: "local-text", Capability: "text", Protocol: "claude-api"}}
		}, protocol: "claude-api"},
		{name: "other channel default", change: func(s *AssistantConfigSnapshot) {
			s.TextModel = "other::local-text"
			s.Channels = append(s.Channels, AssistantChannel{ID: "other", Enabled: true, Models: []string{"local-text"}})
		}, reason: AssistantReasonModelNotConfigured},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := AssistantConfigSnapshot{TextModel: "custom::local-text", AssistantModel: "custom::local-text", Channels: []AssistantChannel{{ID: "custom", Enabled: true, APIFormat: "openai", APIKey: "synthetic", BaseURL: "http://127.0.0.1:3000/v1", Models: []string{"local-text", "other"}}}}
			if tc.change != nil {
				tc.change(&s)
			}
			provider, reason := ResolveAssistantChannelModel(s, s.AssistantModel)
			if reason != tc.reason || provider.Protocol != tc.protocol {
				t.Fatalf("got reason=%q protocol=%q; want reason=%q protocol=%q", reason, provider.Protocol, tc.reason, tc.protocol)
			}
			if reason != "" && (provider.APIKey != "" || provider.BaseURL != "") {
				t.Fatal("rejected provider leaked connection information")
			}
		})
	}
}
