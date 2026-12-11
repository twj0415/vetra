package assets

import "testing"

func TestCollectOwnedAssetDocumentReferences(t *testing.T) {
	resources := map[string]struct{}{}
	raw := `{
		"data":{"storageKey":"resource:resource-1","url":"/api/resources/resource-2/file"},
		"metadata":{"taskId":"task-1","referenceResourceIds":["resource-3"],"errorDetails":"failed near /api/resources/not-a-reference/file"}
	}`
	if err := CollectOwnedDocumentReferences(raw, resources); err != nil {
		t.Fatal(err)
	}
	for _, resourceID := range []string{"resource-1", "resource-2", "resource-3"} {
		if _, exists := resources[resourceID]; !exists {
			t.Fatalf("resource %q was not collected: %#v", resourceID, resources)
		}
	}
	if _, exists := resources["not-a-reference"]; exists {
		t.Fatalf("diagnostic text must not be treated as an actual resource reference: %#v", resources)
	}
}

func TestResourceReferenceFieldsUseExplicitSchema(t *testing.T) {
	resources := map[string]struct{}{}
	raw := `{
		"storage_key":"resource:legacy-snake-case",
		"resourceStorageKey":"resource:guessed-suffix",
		"errorMessage":"failed to load /api/resources/diagnostic-only/file",
		"artifacts":[{"id":"bare-id"}],
		"referenceResourceIds":["explicit-id"],
		"providerArtifactRef":"resource:explicit-artifact"
	}`
	if err := CollectOwnedDocumentReferences(raw, resources); err != nil {
		t.Fatal(err)
	}
	for _, resourceID := range []string{"explicit-id", "explicit-artifact"} {
		if _, exists := resources[resourceID]; !exists {
			t.Fatalf("explicit resource field %q was not collected: %#v", resourceID, resources)
		}
	}
	for _, resourceID := range []string{"legacy-snake-case", "guessed-suffix", "diagnostic-only", "bare-id"} {
		if _, exists := resources[resourceID]; exists {
			t.Fatalf("unregistered field inferred resource %q: %#v", resourceID, resources)
		}
	}
	arrayResources := map[string]struct{}{}
	if err := CollectOwnedDocumentReferences(`{"artifacts":["resource:array-text"]}`, arrayResources); err != nil {
		t.Fatal(err)
	}
	if _, exists := arrayResources["array-text"]; exists {
		t.Fatalf("unnamed array values must not become resource references: %#v", arrayResources)
	}
}

func TestDocumentReferencesResourcesUsesExactResourceID(t *testing.T) {
	candidates := map[string]struct{}{"resource-1": {}}
	if DocumentReferences(`{"storageKey":"resource:resource-10"}`, candidates) {
		t.Fatal("resource-1 must not match resource-10")
	}
	if !DocumentReferences(`{"storageKey":"resource:resource-1"}`, candidates) {
		t.Fatal("exact resource ID should match")
	}
	if DocumentReferences(`generation failed for resource-1`, candidates) {
		t.Fatal("free-form diagnostic text must not be treated as a resource reference")
	}
	if !DocumentReferences(`/api/resources/resource-1/file`, candidates) {
		t.Fatal("a direct resource locator should match")
	}
}
