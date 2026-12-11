package modelcatalog

import "testing"

func TestResolveAssistantGenerationModelPrefersNodeOverride(t *testing.T) {
	snapshot := AssistantConfigSnapshot{
		ImageModel: "gateway::gpt-image-2",
		VideoModel: "gateway::wan3.0-video",
		Channels: []AssistantChannel{{
			ID: "gateway", Enabled: true,
			ModelProfiles: []AssistantModelProfile{
				{Model: "gpt-image-2", Capability: "image"},
				{Model: "gpt-image-2.5-flare", Capability: "image"},
				{Model: "wan3.0-video", Capability: "video"},
			},
		}},
	}

	choice := ResolveAssistantGenerationModel(snapshot, "image", "gateway::gpt-image-2.5-flare")
	if choice.KindMismatch || !choice.FromNode || choice.ModelKey != "gateway::gpt-image-2.5-flare" || choice.Display != "gpt-image-2.5-flare" {
		t.Fatalf("node override: %#v", choice)
	}

	fallback := ResolveAssistantGenerationModel(snapshot, "image", "")
	if fallback.FromNode || fallback.KindMismatch || fallback.ModelKey != "gateway::gpt-image-2" || fallback.Display != "gpt-image-2" {
		t.Fatalf("global default: %#v", fallback)
	}

	unknown := ResolveAssistantGenerationModel(snapshot, "image", "gateway::missing-image")
	if unknown.FromNode || unknown.KindMismatch || unknown.ModelKey != "" {
		t.Fatalf("unknown explicit selection must not use a paid default: %#v", unknown)
	}
}

func TestResolveAssistantGenerationModelRejectsKindMismatch(t *testing.T) {
	snapshot := AssistantConfigSnapshot{
		ImageModel: "gateway::gpt-image-2",
		VideoModel: "gateway::wan3.0-video",
		Channels: []AssistantChannel{{
			ID: "gateway", Enabled: true,
			ModelProfiles: []AssistantModelProfile{
				{Model: "gpt-image-2", Capability: "image"},
				{Model: "wan3.0-video", Capability: "video"},
			},
		}},
	}

	fromCatalog := ResolveAssistantGenerationModel(snapshot, "image", "gateway::wan3.0-video")
	if !fromCatalog.KindMismatch || fromCatalog.ModelKey != "" {
		t.Fatalf("catalog video model on image propose: %#v", fromCatalog)
	}

	fromDefault := ResolveAssistantGenerationModel(snapshot, "image", snapshot.VideoModel)
	if !fromDefault.KindMismatch {
		t.Fatalf("other-kind default should conflict: %#v", fromDefault)
	}

	okVideo := ResolveAssistantGenerationModel(snapshot, "video", "gateway::wan3.0-video")
	if okVideo.KindMismatch || okVideo.ModelKey != "gateway::wan3.0-video" {
		t.Fatalf("matching video selection: %#v", okVideo)
	}
}

func TestResolveAssistantGenerationModelNormalizesUnqualifiedKey(t *testing.T) {
	snapshot := AssistantConfigSnapshot{
		ImageModel: "gateway::gpt-image-2",
		Channels: []AssistantChannel{{
			ID: "gateway", Enabled: true,
			Models:       []string{"gpt-image-2", "gpt-image-2.5-flare"},
			ModelAliases: map[string]string{"legacy-flare": "gpt-image-2.5-flare"},
			ModelProfiles: []AssistantModelProfile{
				{Model: "gpt-image-2", Capability: "image"},
				{Model: "gpt-image-2.5-flare", Capability: "image"},
			},
		}},
	}

	unqualified := ResolveAssistantGenerationModel(snapshot, "image", "gpt-image-2.5-flare")
	if unqualified.KindMismatch || !unqualified.FromNode || unqualified.ModelKey != "gateway::gpt-image-2.5-flare" || unqualified.Display != "gpt-image-2.5-flare" {
		t.Fatalf("unqualified stored model should canonicalize: %#v", unqualified)
	}

	aliased := ResolveAssistantGenerationModel(snapshot, "image", "legacy-flare")
	if aliased.KindMismatch || !aliased.FromNode || aliased.ModelKey != "gateway::gpt-image-2.5-flare" {
		t.Fatalf("alias should canonicalize like frontend: %#v", aliased)
	}

	unknown := ResolveAssistantGenerationModel(snapshot, "image", "not-in-channel-models")
	if unknown.FromNode || unknown.KindMismatch || unknown.ModelKey != "" {
		t.Fatalf("unknown unqualified model must be rejected: %#v", unknown)
	}
}

func TestResolveAssistantGenerationModelInfersCapabilityFromProtocol(t *testing.T) {
	snapshot := AssistantConfigSnapshot{
		ImageModel: "gateway::gpt-image-2",
		Channels: []AssistantChannel{{
			ID: "gateway", Enabled: true,
			Models: []string{"gpt-image-2", "gpt-image-2.5-flare", "mystery"},
			ModelProfiles: []AssistantModelProfile{
				{Model: "gpt-image-2", Capability: "image"},
				{Model: "gpt-image-2.5-flare", Protocol: "openai-image"},
				{Model: "mystery"},
			},
		}},
	}

	inferred := ResolveAssistantGenerationModel(snapshot, "image", "gateway::gpt-image-2.5-flare")
	if inferred.KindMismatch || !inferred.FromNode || inferred.ModelKey != "gateway::gpt-image-2.5-flare" {
		t.Fatalf("empty capability with openai-image protocol should match image: %#v", inferred)
	}

	unknown := ResolveAssistantGenerationModel(snapshot, "image", "gateway::mystery")
	if unknown.FromNode || unknown.KindMismatch || unknown.ModelKey != "" {
		t.Fatalf("unresolved capability must not select another model: %#v", unknown)
	}
}

func TestResolveAssistantGenerationModelSupportsAudioAndImageCapability(t *testing.T) {
	snapshot := AssistantConfigSnapshot{
		ImageModel: "gateway::grok-imagine-image",
		AudioModel: "gateway::tts-1",
		Channels: []AssistantChannel{{
			ID: "gateway", Enabled: true,
			Models: []string{"grok-imagine-image", "tts-1", "gpt-image-2.5-flare"},
			ModelProfiles: []AssistantModelProfile{
				{Model: "grok-imagine-image", Capability: "image", Protocol: "grok-image"},
				{Model: "tts-1", Capability: "audio"},
				{Model: "gpt-image-2.5-flare", Capability: "image", Protocol: "openai-image", CapabilityConfig: &ModelCapabilityConfig{Version: 1, Image: &ImageCapabilityConfig{MaxOutputs: 3}}},
			},
		}},
	}

	audio := ResolveAssistantGenerationModel(snapshot, "audio", "gateway::tts-1")
	if audio.KindMismatch || audio.ModelKey != "gateway::tts-1" || audio.Image != nil {
		t.Fatalf("audio model should resolve: %#v", audio)
	}
	if fallback := ResolveAssistantGenerationModel(snapshot, "audio", ""); fallback.ModelKey != "gateway::tts-1" {
		t.Fatalf("audio default: %#v", fallback)
	}
	if wrong := ResolveAssistantGenerationModel(snapshot, "image", "gateway::tts-1"); !wrong.KindMismatch {
		t.Fatalf("audio model on image node must conflict: %#v", wrong)
	}

	// 未保存能力时按协议默认：grok 不支持透明背景、单次 1 张。
	grok := ResolveAssistantGenerationModel(snapshot, "image", "")
	if grok.Image == nil || grok.Image.TransparentBackground.Supported || grok.Image.MaxOutputs != 1 {
		t.Fatalf("protocol default capability: %#v", grok.Image)
	}
	// 已保存的能力配置优先于协议默认。
	saved := ResolveAssistantGenerationModel(snapshot, "image", "gateway::gpt-image-2.5-flare")
	if saved.Image == nil || saved.Image.MaxOutputs != 3 {
		t.Fatalf("saved capability: %#v", saved.Image)
	}
}
