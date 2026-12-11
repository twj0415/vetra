package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/contextcontract"
	"infinite-canvas/backend/internal/prompts"
	"strings"
)

func (s *Service) AssistantProjectRules(userID string, scope assistantturns.BusinessScope) (*contextcontract.ProjectRules, error) {
	// Independent creation conversations have no implicit project association.
	if scope.Kind != "canvas" {
		return nil, nil
	}
	canvas, err := s.repo.CanvasProjectForUser(userID, scope.ID)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(canvas.ProjectID) == "" {
		return nil, nil
	}
	project, err := s.activeProjectForUser(userID, canvas.ProjectID)
	if err != nil {
		return nil, err
	}
	var profile prompts.StyleProfileDocument
	if strings.TrimSpace(project.StyleProfileJSON) != "" {
		if _, err := prompts.ValidateStyleProfileJSON(project.StyleProfileJSON); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(project.StyleProfileJSON), &profile); err != nil {
			return nil, err
		}
	}
	rules := contextcontract.ProjectRules{ProjectID: project.ID, ProjectRevision: project.Revision, ProfileRevision: profile.Revision,
		AspectRatio: project.AspectRatio, Prompt: profile.Prompt, NegativePrompt: profile.NegativePrompt, ReferenceResourceIDs: []string{}}
	seen := map[string]bool{}
	for _, asset := range profile.Assets {
		if asset.Enabled != nil && !*asset.Enabled {
			continue
		}
		for _, id := range asset.ReferenceResourceIDs {
			if id != "" && !seen[id] {
				seen[id] = true
				rules.ReferenceResourceIDs = append(rules.ReferenceResourceIDs, id)
			}
		}
	}
	raw, err := json.Marshal(rules)
	if err != nil {
		return nil, err
	}
	canonical, err := contextcontract.CanonicalJSON(raw)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(canonical)
	rules.Hash = hex.EncodeToString(sum[:])
	return &rules, nil
}
