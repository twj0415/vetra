package modelcatalog

import (
	"strings"

	"infinite-canvas/backend/internal/assistant"
	"infinite-canvas/backend/internal/protocol"
)

const (
	AssistantReasonModelNotConfigured  = assistant.ReasonModelNotConfigured
	AssistantReasonCredentialMissing   = assistant.ReasonCredentialMissing
	AssistantReasonProtocolUnsupported = assistant.ReasonProtocolUnsupported
)

// assistantProtocols 是助手会话支持的文本协议。配置里历史上同时出现
// "responses" 与 "openai-response" 两种写法，这里都接受并归一。
var assistantProtocols = map[string]string{
	"chat-completion": "chat-completion",
	"claude-api":      "claude-api",
	"responses":       "responses",
	"openai-response": "responses",
}

type AssistantModelProfile struct {
	CapabilityConfig *ModelCapabilityConfig `json:"capabilityConfig,omitempty"`
	Model            string                 `json:"model"`
	Capability       string                 `json:"capability"`
	Protocol         string                 `json:"protocol"`
}

type AssistantChannel struct {
	ID            string                  `json:"id"`
	Name          string                  `json:"name"`
	BaseURL       string                  `json:"baseUrl"`
	APIKey        string                  `json:"apiKey"`
	Enabled       bool                    `json:"enabled"`
	Pinned        bool                    `json:"pinned"`
	Scope         string                  `json:"scope"`
	APIFormat     string                  `json:"apiFormat"`
	InterfaceType string                  `json:"interfaceType"`
	Models        []string                `json:"models"`
	ModelAliases  map[string]string       `json:"modelAliases"`
	ModelProfiles []AssistantModelProfile `json:"modelProfiles"`
}

type AssistantConfigSnapshot struct {
	Revision       int64              `json:"-"`
	AssistantModel string             `json:"assistantModel"`
	TextModel      string             `json:"textModel"`
	ImageModel     string             `json:"imageModel"`
	VideoModel     string             `json:"videoModel"`
	AudioModel     string             `json:"audioModel"`
	BaseURL        string             `json:"baseUrl"`
	Channels       []AssistantChannel `json:"channels"`
}

func SplitModelKey(value string) (channelID, modelID string) {
	trimmed := strings.TrimSpace(value)
	if idx := strings.Index(trimmed, "::"); idx >= 0 {
		return strings.TrimSpace(trimmed[:idx]), strings.TrimSpace(trimmed[idx+2:])
	}
	return "", trimmed
}

func AssistantReasonMessage(reason string) string {
	switch reason {
	case AssistantReasonCredentialMissing:
		return "该渠道还没有可用的密钥"
	case AssistantReasonProtocolUnsupported:
		return "该模型的协议不支持内置助手会话"
	case assistant.ReasonModelLimitsInvalid:
		return "模型的上下文窗口或输出上限配置无效，请重新保存该文本模型的设置"
	case assistant.ReasonToolParameterModeInvalid:
		return "工具参数模式配置无效，请重新保存该文本模型的设置"
	default:
		return "尚未选择可用的助手文本模型"
	}
}

func AssistantUnavailable(reason, message string) error {
	return &assistant.UnavailableError{Reason: reason, Message: message}
}

// ResolveAssistantProvider applies catalog selection to a loaded snapshot.
// Secrets never appear in error messages.
func ResolveAssistantProvider(snapshot AssistantConfigSnapshot) (assistant.Provider, error) {
	selection := strings.TrimSpace(snapshot.AssistantModel)
	if selection == "" {
		selection = strings.TrimSpace(snapshot.TextModel)
	}
	provider, reason := ResolveAssistantChannelModel(snapshot, selection)
	if reason != "" {
		return assistant.Provider{}, AssistantUnavailable(reason, AssistantReasonMessage(reason))
	}
	return provider, nil
}

func ResolveAssistantChannelModel(snapshot AssistantConfigSnapshot, modelKey string) (assistant.Provider, string) {
	if modelKey == "" {
		return assistant.Provider{}, AssistantReasonModelNotConfigured
	}
	channelID, modelID := SplitModelKey(modelKey)
	if modelID == "" {
		return assistant.Provider{}, AssistantReasonModelNotConfigured
	}
	channel, found := FindAssistantChannel(snapshot.Channels, channelID, modelID)
	if !found {
		return assistant.Provider{}, AssistantReasonModelNotConfigured
	}
	modelID = assistantModelAlias(channel, modelID)
	if !assistantChannelHasModel(channel, modelID) {
		return assistant.Provider{}, AssistantReasonModelNotConfigured
	}
	protocol, protocolOK := ChannelModelProtocol(channel, modelID)
	if !protocolOK {
		protocol, protocolOK = defaultTextModelProtocol(snapshot, channel, modelID)
	}
	if !protocolOK {
		return assistant.Provider{}, AssistantReasonModelNotConfigured
	}
	if protocol == "" {
		return assistant.Provider{}, AssistantReasonProtocolUnsupported
	}
	provider := assistant.Provider{
		ChannelID: channel.ID, ChannelName: AssistantChannelName(channel),
		Model: modelID, ModelKey: modelKey, Protocol: protocol,
		BaseURL: strings.TrimSpace(channel.BaseURL), APIKey: strings.TrimSpace(channel.APIKey),
	}
	for _, profile := range channel.ModelProfiles {
		if profile.Model == modelID && profile.CapabilityConfig != nil && profile.CapabilityConfig.Text != nil {
			text := profile.CapabilityConfig.Text
			provider.ToolParameterMode = text.ToolParameterMode
			provider.ContextWindow, provider.MaxOutputTokens = text.ContextWindow, text.MaxOutputTokens
			break
		}
	}
	if mode := provider.EffectiveToolParameterMode(); mode != assistant.ToolParameterModeStrict && mode != assistant.ToolParameterModeCompatible {
		return assistant.Provider{}, assistant.ReasonToolParameterModeInvalid
	}
	// 与保存时的校验同一规则：已存的配置被手改或来自旧版本时，拒绝启动而不是带着坏值运行。
	if !assistant.ValidModelLimits(provider.ContextWindow, provider.MaxOutputTokens) {
		return assistant.Provider{}, assistant.ReasonModelLimitsInvalid
	}
	provider.ContextWindow, provider.MaxOutputTokens = assistant.EffectiveModelLimits(provider.ContextWindow, provider.MaxOutputTokens)
	if provider.BaseURL == "" {
		provider.BaseURL = strings.TrimSpace(snapshot.BaseURL)
	}
	if provider.APIKey == "" {
		return assistant.Provider{}, AssistantReasonCredentialMissing
	}
	if provider.BaseURL == "" {
		return assistant.Provider{}, AssistantReasonModelNotConfigured
	}
	return provider, ""
}

func FindAssistantChannel(channels []AssistantChannel, channelID, modelID string) (AssistantChannel, bool) {
	if channelID != "" {
		for _, channel := range channels {
			if channel.ID == channelID && channel.Enabled {
				return channel, true
			}
		}
		return AssistantChannel{}, false
	}
	for _, channel := range channels {
		if !channel.Enabled {
			continue
		}
		if assistantChannelHasModel(channel, assistantModelAlias(channel, modelID)) {
			return channel, true
		}
	}
	return AssistantChannel{}, false
}

// A custom channel may only persist a models list. The user's default text
// selection supplies the capability in that case; explicit profiles still win.
func defaultTextModelProtocol(snapshot AssistantConfigSnapshot, channel AssistantChannel, modelID string) (string, bool) {
	if channel.Scope == "system" || channel.Pinned {
		return "", false
	}
	for _, profile := range channel.ModelProfiles {
		if strings.TrimSpace(profile.Model) == modelID {
			return "", false
		}
	}
	textChannelID, textModelID := SplitModelKey(snapshot.TextModel)
	textChannel, found := FindAssistantChannel(snapshot.Channels, textChannelID, textModelID)
	if !found || textChannel.ID != channel.ID || assistantModelAlias(channel, textModelID) != modelID {
		return "", false
	}
	declared := strings.TrimSpace(channel.InterfaceType)
	if declared == "" {
		switch strings.TrimSpace(channel.APIFormat) {
		case "", "openai":
			declared = "chat-completion"
		case "claude":
			declared = "claude-api"
		default:
			return "", true
		}
	}
	return assistantProtocols[declared], true
}

func ChannelModelProtocol(channel AssistantChannel, modelID string) (string, bool) {
	for _, profile := range channel.ModelProfiles {
		if profile.Model != modelID {
			continue
		}
		capability := strings.TrimSpace(profile.Capability)
		if capability != "" && capability != "text" {
			return "", false
		}
		declared := strings.TrimSpace(profile.Protocol)
		if declared == "" {
			return "chat-completion", true
		}
		normalized, supported := assistantProtocols[declared]
		if !supported {
			return "", true
		}
		return normalized, true
	}
	return "", false
}

func AssistantChannelName(channel AssistantChannel) string {
	if name := strings.TrimSpace(channel.Name); name != "" {
		return name
	}
	return channel.ID
}

func AssistantGenerationModelKey(snapshot AssistantConfigSnapshot, kind string) (display string, modelKey string) {
	switch kind {
	case "image":
		modelKey = strings.TrimSpace(snapshot.ImageModel)
	case "video":
		modelKey = strings.TrimSpace(snapshot.VideoModel)
	case "audio":
		modelKey = strings.TrimSpace(snapshot.AudioModel)
	default:
		return "", ""
	}
	_, display = SplitModelKey(modelKey)
	return display, modelKey
}

var assistantGenerationKinds = []string{"image", "video", "audio"}

func isAssistantGenerationKind(kind string) bool {
	for _, candidate := range assistantGenerationKinds {
		if candidate == kind {
			return true
		}
	}
	return false
}

// AssistantGenerationChoice 是一次生成提议要用的有效模型：节点显式设置优先于全局默认。
// Image 是该图片模型的有效能力配置；未知或非图片模型为 nil。
type AssistantGenerationChoice struct {
	Display      string
	ModelKey     string
	FromNode     bool
	KindMismatch bool
	Image        *ImageCapabilityConfig
}

func ResolveAssistantGenerationModel(snapshot AssistantConfigSnapshot, kind, selectedModel string) AssistantGenerationChoice {
	kind = normalizeCapability(kind)
	selected := strings.TrimSpace(selectedModel)
	if selected != "" {
		normalized := normalizeAssistantGenerationModel(snapshot, selected)
		if normalized != "" {
			if assistantGenerationModelConflictsKind(snapshot, normalized, kind) {
				return AssistantGenerationChoice{KindMismatch: true}
			}
			if assistantGenerationModelMatchesKind(snapshot, normalized, kind) {
				_, display := SplitModelKey(normalized)
				return AssistantGenerationChoice{Display: display, ModelKey: normalized, FromNode: true, Image: assistantGenerationImageCapability(snapshot, normalized, kind)}
			}
		}
		// An explicit but unresolved choice must never turn into a paid default.
		return AssistantGenerationChoice{}
	}
	display, modelKey := AssistantGenerationModelKey(snapshot, kind)
	return AssistantGenerationChoice{Display: display, ModelKey: modelKey, Image: assistantGenerationImageCapability(snapshot, modelKey, kind)}
}

// assistantGenerationImageCapability 与前端 modelCapabilityConfigFor 的回退一致：
// 已保存的图片能力优先，未保存时按协议默认值推断。找不到渠道时返回 nil，由生成时校验兜底。
func assistantGenerationImageCapability(snapshot AssistantConfigSnapshot, modelKey, kind string) *ImageCapabilityConfig {
	if kind != "image" || strings.TrimSpace(modelKey) == "" {
		return nil
	}
	channelID, modelID := SplitModelKey(modelKey)
	var channel AssistantChannel
	var ok bool
	if channelID != "" {
		channel, ok = findEnabledAssistantChannel(snapshot, channelID)
	} else {
		channel, ok = findEnabledAssistantChannelForModel(snapshot, modelID)
	}
	if !ok {
		return nil
	}
	var selected *AssistantModelProfile
	for index := range channel.ModelProfiles {
		profile := &channel.ModelProfiles[index]
		if strings.TrimSpace(profile.Model) != modelID {
			continue
		}
		// 旧迁移可能留下重复条目，优先带完整图片能力的那条。
		if profile.CapabilityConfig != nil && profile.CapabilityConfig.Image != nil {
			selected = profile
			break
		}
		if selected == nil {
			selected = profile
		}
	}
	protocol := strings.TrimSpace(channel.InterfaceType)
	if selected != nil && strings.TrimSpace(selected.Protocol) != "" {
		protocol = strings.TrimSpace(selected.Protocol)
	}
	image := DefaultImageCapabilityConfig(protocol, modelID)
	if selected != nil && selected.CapabilityConfig != nil && selected.CapabilityConfig.Image != nil {
		configured := *selected.CapabilityConfig.Image
		image = &configured
	}
	return applyModelSpecificImageCapability(image, protocol, modelID, channel.APIFormat)
}

func assistantGenerationModelMatchesKind(snapshot AssistantConfigSnapshot, modelKey, kind string) bool {
	if !isAssistantGenerationKind(kind) {
		return false
	}
	modelKey = strings.TrimSpace(modelKey)
	if modelKey == "" {
		return false
	}
	_, defaultKey := AssistantGenerationModelKey(snapshot, kind)
	if modelKey == defaultKey {
		return true
	}
	capability, found := assistantGenerationModelCapability(snapshot, modelKey)
	return found && capability == kind
}

func assistantGenerationModelConflictsKind(snapshot AssistantConfigSnapshot, modelKey, kind string) bool {
	if !isAssistantGenerationKind(kind) {
		return true
	}
	modelKey = strings.TrimSpace(modelKey)
	if modelKey == "" {
		return false
	}
	for _, other := range assistantGenerationKinds {
		if other == kind {
			continue
		}
		if _, otherDefault := AssistantGenerationModelKey(snapshot, other); otherDefault != "" && modelKey == otherDefault {
			return true
		}
	}
	capability, found := assistantGenerationModelCapability(snapshot, modelKey)
	if !found || capability == "" {
		return false
	}
	return capability != kind
}

func normalizeAssistantGenerationModel(snapshot AssistantConfigSnapshot, value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	channelID, modelID := SplitModelKey(value)
	if modelID == "" {
		return ""
	}
	if channelID != "" {
		channel, ok := findEnabledAssistantChannel(snapshot, channelID)
		if !ok {
			return ""
		}
		resolved := assistantModelAlias(channel, modelID)
		if !assistantChannelHasModel(channel, resolved) {
			return ""
		}
		return encodeAssistantModelKey(channel.ID, resolved)
	}
	channel, ok := findEnabledAssistantChannelForModel(snapshot, modelID)
	if !ok {
		return ""
	}
	resolved := assistantModelAlias(channel, modelID)
	if !assistantChannelHasModel(channel, resolved) {
		return ""
	}
	return encodeAssistantModelKey(channel.ID, resolved)
}

func encodeAssistantModelKey(channelID, modelID string) string {
	channelID = strings.TrimSpace(channelID)
	modelID = strings.TrimSpace(modelID)
	if channelID == "" {
		return modelID
	}
	return channelID + "::" + modelID
}

func assistantModelAlias(channel AssistantChannel, modelID string) string {
	if alias := strings.TrimSpace(channel.ModelAliases[modelID]); alias != "" {
		return alias
	}
	return strings.TrimSpace(modelID)
}

func findEnabledAssistantChannel(snapshot AssistantConfigSnapshot, channelID string) (AssistantChannel, bool) {
	for _, channel := range snapshot.Channels {
		if channel.Enabled && channel.ID == channelID {
			return channel, true
		}
	}
	return AssistantChannel{}, false
}

func findEnabledAssistantChannelForModel(snapshot AssistantConfigSnapshot, modelID string) (AssistantChannel, bool) {
	for _, channel := range snapshot.Channels {
		if !channel.Enabled {
			continue
		}
		if assistantChannelHasModel(channel, assistantModelAlias(channel, modelID)) || assistantChannelHasModel(channel, modelID) {
			return channel, true
		}
	}
	return AssistantChannel{}, false
}

// assistantChannelHasModel 在渠道 models 有条目时按列表判定，与前端
// normalizeModelOptionValue 一致；列表缺省时回退 modelProfiles，兼容不完整快照。
func assistantChannelHasModel(channel AssistantChannel, modelID string) bool {
	modelID = strings.TrimSpace(modelID)
	if modelID == "" {
		return false
	}
	listed := false
	for _, name := range channel.Models {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		listed = true
		if name == modelID {
			return true
		}
	}
	if listed {
		return false
	}
	for _, profile := range channel.ModelProfiles {
		if strings.TrimSpace(profile.Model) == modelID {
			return true
		}
	}
	return false
}

func assistantGenerationModelCapability(snapshot AssistantConfigSnapshot, modelKey string) (string, bool) {
	channelID, modelID := SplitModelKey(modelKey)
	if modelID == "" {
		return "", false
	}
	for _, channel := range snapshot.Channels {
		if !channel.Enabled {
			continue
		}
		if channelID != "" && channel.ID != channelID {
			continue
		}
		for _, profile := range channel.ModelProfiles {
			if strings.TrimSpace(profile.Model) != modelID {
				continue
			}
			capability := assistantProfileCapability(profile)
			if capability == "" {
				return "", false
			}
			return capability, true
		}
	}
	return "", false
}

// assistantProfileCapability 显式 capability 优先；未标注时按协议推断。
// openai-image 等已迁出 host builtin 的插件协议仍能通过协议 ID 映射到 image。
func assistantProfileCapability(profile AssistantModelProfile) string {
	if capability := normalizeCapability(profile.Capability); capability != "" {
		return capability
	}
	protocolID := strings.TrimSpace(profile.Protocol)
	if protocolID == "" {
		return ""
	}
	if meta, ok := LookupFromRegistry(protocol.Builtins())(protocolID); ok {
		if capability := normalizeCapability(protocolCapabilityFromMetadata(meta)); capability != "" {
			return capability
		}
	}
	return normalizeCapability(capabilityFromTaskType(protocolID))
}
