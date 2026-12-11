package plugins

import (
	"encoding/json"
	"fmt"
	"infinite-canvas/backend/internal/protocol"
)

// Dependency versions are exact: package upgrades must keep all dependents valid.
func validateProfessionalRegistry(records []RegistryRecord) error {
	manifests := map[string]protocol.Manifest{}
	ids := map[string]string{}
	for _, row := range records {
		var m protocol.Manifest
		if err := json.Unmarshal(row.Raw, &m); err != nil {
			return err
		}
		manifests[row.ID] = m
		for _, p := range m.Contributes.Professional {
			if owner := ids[p.ID]; owner != "" && owner != row.ID {
				return fmt.Errorf("professional id %q conflicts with plugin %q", p.ID, owner)
			}
			ids[p.ID] = row.ID
		}
	}
	for id, m := range manifests {
		if !m.Metadata.Enabled {
			continue
		}
		for _, d := range m.Contributes.Dependencies {
			installed, ok := manifests[d.ID]
			if !ok || !installed.Metadata.Enabled || installed.Metadata.Version != d.Version {
				return fmt.Errorf("plugin %q requires enabled %s@%s", id, d.ID, d.Version)
			}
		}
	}
	visiting, visited := map[string]bool{}, map[string]bool{}
	var visit func(string) error
	visit = func(id string) error {
		if visiting[id] {
			return fmt.Errorf("plugin dependency cycle at %q", id)
		}
		if visited[id] {
			return nil
		}
		visiting[id] = true
		for _, dependency := range manifests[id].Contributes.Dependencies {
			if _, exists := manifests[dependency.ID]; exists {
				if err := visit(dependency.ID); err != nil {
					return err
				}
			}
		}
		visiting[id], visited[id] = false, true
		return nil
	}
	for id := range manifests {
		if err := visit(id); err != nil {
			return err
		}
	}
	return nil
}
