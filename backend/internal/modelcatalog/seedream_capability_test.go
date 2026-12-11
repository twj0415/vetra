package modelcatalog

import "testing"

func TestSeedreamCapabilitiesUpgradeOnlyUnmodifiedDefaults(t *testing.T) {
	const name = "dola-seedream-5-0-pro-260628"
	legacy := DefaultImageCapabilityConfig("openai-image", "")
	got := ApplyModelSpecificImageCapability(legacy, "openai-image", name, "openai")
	if got.Size.Default != "2K" || got.References.MaxImages != 10 || got.References.MaskSupported || got.Quality.Supported {
		t.Fatalf("profile=%#v", got)
	}
	legacy.References.MaxImages = 2
	if got := ApplyModelSpecificImageCapability(legacy, "openai-image", name, "openai"); got.References.MaxImages != 2 || got != legacy {
		t.Fatal("explicit channel limits were replaced")
	}
	if got := DefaultImageCapabilityConfig("gemini-image", name); got.Size.Default == "2K" {
		t.Fatal("model name changed an unrelated protocol")
	}
	for _, alias := range []string{"doubao-seedream-5-0-pro-260628", "DOUBAO-SEEDREAM-5-0-PRO-260628"} {
		got := DefaultImageCapabilityConfig("openai-image", alias)
		if got.Generation == nil || !*got.Generation || got.LayerDecomposition == nil || !*got.LayerDecomposition {
			t.Fatalf("official Seedream Pro capabilities missing for %q: %#v", alias, got)
		}
	}
	qwen := DefaultImageCapabilityConfig("302-qwen-image-layered", "qwen-image-layered")
	if qwen.Generation == nil || *qwen.Generation || qwen.LayerDecomposition == nil || !*qwen.LayerDecomposition {
		t.Fatalf("dedicated layer protocol capabilities are incorrect: %#v", qwen)
	}
}
