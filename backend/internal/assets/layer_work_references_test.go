package assets

import "testing"

func TestLayerWorkReferencesProtectSourceAndLayers(t *testing.T) {
	raw := `{"metadata":{"imageLayersWork":{"sourceResourceId":"original","layers":[{"storageKey":"resource:layer-a"},{"storageKey":"resource:layer-b"}]}}}`
	found := map[string]struct{}{}
	if err := CollectOwnedDocumentReferences(raw, found); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"original", "layer-a", "layer-b"} {
		if _, ok := found[id]; !ok {
			t.Fatalf("missing owned reference %s", id)
		}
	}
}
