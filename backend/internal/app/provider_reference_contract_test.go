package app

import (
	"context"
	"testing"
)

func TestInstalledMediaContractOverridesLegacyGuess(t *testing.T) {
	ctx := withProtocolRegistry(context.Background(), loadOfficialFallbackRegistry())
	for _, protocol := range []string{"grok-image", "chat-completion", "openai-response", "claude-api"} {
		policy := providerMediaHydrationPolicyFor(ctx, canvasGenerationInput{Config: providerConfig{InterfaceType: protocol}})
		if policy.RequireURL || !policy.PreferURL {
			t.Fatalf("%s lost optional object-storage URL transport: %#v", protocol, policy)
		}
	}
	inline := providerMediaHydrationPolicyFor(ctx, canvasGenerationInput{Config: providerConfig{InterfaceType: "newapi", Model: "future-model"}})
	if inline.RequireURL {
		t.Fatal("installed multipart contract ignored")
	}
	remote := providerMediaHydrationPolicyFor(ctx, canvasGenerationInput{Config: providerConfig{InterfaceType: "newapi-channel-2", Model: "future-model"}})
	if !remote.RequireURL {
		t.Fatal("URL-only contract ignored")
	}
}
