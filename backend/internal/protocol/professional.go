package protocol

import (
	"fmt"
	"path"
	"strings"
)

// Professional manifests reference host implementations; they cannot declare code execution.
type ManifestProfessional struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Features     []string `json:"features"`
	Instructions string   `json:"instructions,omitempty"`
}
type ManifestSkill struct {
	ID   string `json:"id"`
	Path string `json:"path"`
}
type ManifestDependency struct {
	ID      string `json:"id"`
	Version string `json:"version"`
}

func validateProfessional(manifest Manifest) error {
	c := manifest.Contributes
	if len(c.Professional)+len(c.Skills)+len(c.Dependencies) == 0 {
		return nil
	}
	if manifest.APIVersion != "vetra.plugin/v3" {
		return fmt.Errorf("professional contributions require vetra.plugin/v3")
	}
	if manifest.Runtime.Backend != "" && manifest.Runtime.Backend != "declarative" {
		return fmt.Errorf("professional packages support declarative execution only")
	}
	seen := map[string]bool{}
	for _, p := range c.Professional {
		if !validManifestIdentifier(p.ID) || seen[p.ID] || strings.TrimSpace(p.Name) == "" || len(p.Instructions) > 16384 {
			return fmt.Errorf("invalid or duplicate professional contribution %q", p.ID)
		}
		seen[p.ID] = true
		if len(p.Features) == 0 {
			return fmt.Errorf("professional contribution %q needs implemented feature references", p.ID)
		}
		features := map[string]bool{}
		for _, f := range p.Features {
			if strings.TrimSpace(f) == "" || features[f] {
				return fmt.Errorf("empty or duplicate feature %q", f)
			}
			features[f] = true
		}
	}
	seen = map[string]bool{}
	paths := map[string]bool{}
	for _, s := range c.Skills {
		if !validManifestIdentifier(s.ID) || seen[s.ID] || paths[s.Path] || !strings.HasPrefix(s.Path, "skills/") || path.Clean(s.Path) != s.Path || strings.Contains(s.Path, "..") || strings.ContainsRune(s.Path, 92) {
			return fmt.Errorf("invalid or duplicate plugin skill %q", s.ID)
		}
		seen[s.ID] = true
		paths[s.Path] = true
	}
	seen = map[string]bool{}
	for _, d := range c.Dependencies {
		if !validManifestIdentifier(d.ID) || d.ID == manifest.Metadata.ID || seen[d.ID] || strings.TrimSpace(d.Version) == "" {
			return fmt.Errorf("invalid or duplicate plugin dependency %q", d.ID)
		}
		seen[d.ID] = true
	}
	return nil
}
func validateProfessionalFiles(manifest Manifest, files map[string][]byte) error {
	for _, s := range manifest.Contributes.Skills {
		entry := path.Join(s.Path, "SKILL.md")
		if len(files[entry]) == 0 || len(files[entry]) > 256<<10 {
			return fmt.Errorf("plugin skill %q requires SKILL.md within 256 KiB", s.ID)
		}
	}
	return nil
}
