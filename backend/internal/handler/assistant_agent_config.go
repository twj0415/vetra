package handler

import (
	"slices"

	"infinite-canvas/backend/internal/assistant"
)

type assistantAgentConfig struct {
	ThinkingLevel string `json:"agentThinkingLevel"`
	SkillLoading  string `json:"agentSkillLoading"`
}

// normalizeAssistantAgentConfig 缺省整份配置时使用默认值；显式传入的字段必须都是合法取值。
func normalizeAssistantAgentConfig(config *assistantAgentConfig) (assistantAgentConfig, bool) {
	value := assistantAgentConfig{ThinkingLevel: assistant.DefaultThinkingLevel, SkillLoading: assistant.DefaultSkillLoading}
	if config != nil {
		value = *config
	}
	return value, slices.Contains(assistant.ThinkingLevels, value.ThinkingLevel) && slices.Contains(assistant.SkillLoadingModes, value.SkillLoading)
}

func validAssistantSkillMode(mode string, count int) bool {
	switch mode {
	case "", "default":
		return true
	case "disabled":
		return count == 0
	case "explicit":
		return count > 0
	default:
		return false
	}
}
