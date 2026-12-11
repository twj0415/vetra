package appearance

import "testing"

func TestDefaultVTBranding(t *testing.T) {
	result := publicSetting(nil, DefaultSetting())
	if result.BrandName != "Vetra" || result.BrandSlug != "vetra" {
		t.Fatalf("unexpected default identity: %q %q", result.BrandName, result.BrandSlug)
	}
	if result.LogoURL != "/logo.svg" || result.DarkLogoURL != "/logo.svg" || result.SEOTitle != result.BrandName {
		t.Fatalf("default appearance is inconsistent: %#v", result)
	}
}
