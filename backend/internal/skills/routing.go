package skills

import (
	"encoding/json"
	"strings"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
)

// RoutingMetadata is package-owned guidance, never an authorization grant.
// Identity and version come from the content-addressed package pin.
type RoutingMetadata struct {
	SchemaVersion int      `json:"schemaVersion"`
	Intents       []string `json:"intents"`
	Excludes      []string `json:"excludes"`
	RequiredInputs []string `json:"requiredInputs"`
	Steps         []string `json:"steps"`
	OutputFormat  string   `json:"outputFormat"`
	Tools         []string `json:"tools"`
	ArtifactTypes []string `json:"artifactTypes"`
	Media         []string `json:"media"`
}

func (s *Service) routingMetadata(userID string, pin Pin, files []model.SkillFile) (*RoutingMetadata, error) {
	for _, file := range files {
		if file.Path != "vetra-skill.json" { continue }
		entry, err := s.AgentFile(userID, pin, file.Path)
		if err != nil { return nil, err }
		var metadata RoutingMetadata
		if len(entry.Content) > 8192 || json.Unmarshal([]byte(entry.Content), &metadata) != nil || metadata.SchemaVersion != 1 {
			return nil, kernel.BadAuthRequest("技能路由元数据无效，请修正 vetra-skill.json 后重新安装")
		}
		for _, values := range [][]string{metadata.Intents, metadata.Excludes, metadata.RequiredInputs, metadata.Steps, metadata.Tools, metadata.ArtifactTypes, metadata.Media} {
			if len(values) > 16 { return nil, kernel.BadAuthRequest("技能路由元数据每组最多 16 项") }
			for _, value := range values {
				if strings.TrimSpace(value) == "" || len(value) > 600 { return nil, kernel.BadAuthRequest("技能路由元数据包含空白或过长条目") }
			}
		}
		if len(metadata.OutputFormat) > 600 { return nil, kernel.BadAuthRequest("技能输出格式说明过长") }
		return &metadata, nil
	}
	return nil, nil
}

// AvailableAgentCatalog includes all currently usable installed skills. Favorites
// remain a library preference and do not gate automatic creation routing.
func (s *Service) AvailableAgentCatalog(userID string) ([]AgentCatalogItem, error) {
	return s.agentCatalog(userID, true)
}
