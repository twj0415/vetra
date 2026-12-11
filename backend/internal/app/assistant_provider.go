package app

import (
	"encoding/json"

	"infinite-canvas/backend/internal/assistant"
	"infinite-canvas/backend/internal/modelcatalog"
	"infinite-canvas/backend/internal/workspace"
)

const (
	AssistantReasonModelNotConfigured  = assistant.ReasonModelNotConfigured
	AssistantReasonCredentialMissing   = assistant.ReasonCredentialMissing
	AssistantReasonProtocolUnsupported = assistant.ReasonProtocolUnsupported
)

type AssistantUnavailableError = assistant.UnavailableError
type AssistantProvider = assistant.Provider

func assistantUnavailable(reason, message string) error {
	return modelcatalog.AssistantUnavailable(reason, message)
}

type assistantModelProfile = modelcatalog.AssistantModelProfile
type assistantChannel = modelcatalog.AssistantChannel
type assistantConfigSnapshot = modelcatalog.AssistantConfigSnapshot

func (s *Service) assistantConfig() (assistantConfigSnapshot, error) {
	var snapshot assistantConfigSnapshot
	store, err := workspace.NewProviderConfig(s.dataDir)
	if err != nil {
		return snapshot, err
	}
	effective, _, err := store.LoadEffectiveModelConfig()
	if err != nil {
		return snapshot, assistantUnavailable(AssistantReasonModelNotConfigured, "本地模型配置不可读")
	}
	body, err := json.Marshal(effective.Config)
	if err != nil {
		return snapshot, err
	}
	if len(body) == 0 {
		return snapshot, assistantUnavailable(AssistantReasonModelNotConfigured, "本地模型配置为空")
	}
	if err := json.Unmarshal(body, &snapshot); err != nil {
		return snapshot, assistantUnavailable(AssistantReasonModelNotConfigured, "本地模型配置无法解析")
	}
	snapshot.Revision = effective.Revision
	return snapshot, nil
}

func (s *Service) ResolveAssistantProvider() (AssistantProvider, error) {
	snapshot, err := s.assistantConfig()
	if err != nil {
		return AssistantProvider{}, err
	}
	return modelcatalog.ResolveAssistantProvider(snapshot)
}

func assistantReasonMessage(reason string) string {
	return modelcatalog.AssistantReasonMessage(reason)
}

func (s *Service) resolveAssistantChannelModel(snapshot assistantConfigSnapshot, modelKey string) (AssistantProvider, string) {
	return modelcatalog.ResolveAssistantChannelModel(snapshot, modelKey)
}

func findAssistantChannel(channels []assistantChannel, channelID, modelID string) (assistantChannel, bool) {
	return modelcatalog.FindAssistantChannel(channels, channelID, modelID)
}

func channelModelProtocol(channel assistantChannel, modelID string) (string, bool) {
	return modelcatalog.ChannelModelProtocol(channel, modelID)
}

func (s *Service) AssistantGenerationModel(kind string) (display string, modelKey string) {
	display, modelKey, _, _, _ = s.ResolveAssistantGenerationModel(kind, "")
	return display, modelKey
}

func (s *Service) AssistantGenerationModelSnapshot(kind string) (display string, modelKey string, revision int64, err error) {
	display, modelKey, revision, _, err = s.ResolveAssistantGenerationModel(kind, "")
	return
}

func (s *Service) ResolveAssistantGenerationModel(kind, selectedModel string) (display string, modelKey string, revision int64, kindMismatch bool, err error) {
	choice, revision, err := s.resolveAssistantGenerationChoice(kind, selectedModel)
	if err != nil {
		return "", "", 0, false, err
	}
	return choice.Display, choice.ModelKey, revision, choice.KindMismatch, nil
}

func (s *Service) resolveAssistantGenerationChoice(kind, selectedModel string) (modelcatalog.AssistantGenerationChoice, int64, error) {
	snapshot, err := s.assistantConfig()
	if err != nil {
		return modelcatalog.AssistantGenerationChoice{}, 0, err
	}
	return modelcatalog.ResolveAssistantGenerationModel(snapshot, kind, selectedModel), snapshot.Revision, nil
}

func assistantChannelName(channel assistantChannel) string {
	return modelcatalog.AssistantChannelName(channel)
}

// ResolveGenerationModelCapability 解析指定生成模型的能力配置，用于创作助手上下文注入。
// kind 是 "image" 或 "video"，modelKey 是完整模型标识（channelID::modelID）。
// 返回的能力配置是公开的归一化结构，可直接序列化到助手上下文。
func (s *Service) ResolveGenerationModelCapability(kind, modelKey string) (any, error) {
	snapshot, err := s.assistantConfig()
	if err != nil {
		return nil, err
	}
	choice := modelcatalog.ResolveAssistantGenerationModel(snapshot, kind, modelKey)
	if choice.KindMismatch || choice.ModelKey == "" {
		return nil, nil
	}
	channelID, modelID := modelcatalog.SplitModelKey(choice.ModelKey)
	channel, found := findAssistantChannel(snapshot.Channels, channelID, modelID)
	if !found {
		return nil, nil
	}
	for _, profile := range channel.ModelProfiles {
		if profile.Model == modelID && profile.CapabilityConfig != nil {
			if kind == "image" && profile.CapabilityConfig.Image != nil {
				return profile.CapabilityConfig.Image, nil
			}
			if kind == "video" && profile.CapabilityConfig.Video != nil {
				return profile.CapabilityConfig.Video, nil
			}
		}
	}
	// 模型存在但没有显式配置能力时，返回协议默认能力
	protocol, _ := channelModelProtocol(channel, modelID)
	if protocol == "" {
		return nil, nil
	}
	defaultConfig := modelcatalog.DefaultModelCapabilityConfigForModel(protocol, modelID)
	if defaultConfig == nil {
		return nil, nil
	}
	if kind == "image" {
		return defaultConfig.Image, nil
	}
	if kind == "video" {
		return defaultConfig.Video, nil
	}
	return nil, nil
}
