package modelcatalog

import (
	"encoding/json"
	"strings"

	"infinite-canvas/backend/internal/model"
)

type LocalChannelModel struct {
	ChannelID        string
	BaseURL          string
	Enabled          bool
	Model            string
	DisplayName      string
	Capability       string
	Protocol         string
	CapabilityConfig any
}

type localChannelSnapshot struct {
	ID            string              `json:"id"`
	BaseURL       string              `json:"baseUrl"`
	Enabled       *bool               `json:"enabled"`
	Models        []string            `json:"models"`
	ModelProfiles []localModelProfile `json:"modelProfiles"`
}

type localModelProfile struct {
	Model            string          `json:"model"`
	DisplayName      string          `json:"displayName"`
	Capability       string          `json:"capability"`
	Protocol         string          `json:"protocol"`
	CapabilityConfig json.RawMessage `json:"capabilityConfig"`
}

func ParseLocalChannelModels(body []byte) []LocalChannelModel {
	var snapshot struct {
		Channels []localChannelSnapshot `json:"channels"`
	}
	if json.Unmarshal(body, &snapshot) != nil {
		return nil
	}
	var result []LocalChannelModel
	for _, channel := range snapshot.Channels {
		if strings.TrimSpace(channel.ID) == "" {
			continue
		}
		result = channel.appendModels(result)
	}
	return result
}

func (channel localChannelSnapshot) appendModels(result []LocalChannelModel) []LocalChannelModel {
	profiles := make(map[string]LocalChannelModel, len(channel.ModelProfiles))
	for _, profile := range channel.ModelProfiles {
		item := LocalChannelModel{
			DisplayName: strings.TrimSpace(profile.DisplayName),
			Capability:  profile.Capability,
			Protocol:    profile.Protocol,
		}
		if raw := profile.CapabilityConfig; len(raw) > 0 {
			var value any
			if json.Unmarshal(raw, &value) == nil {
				item.CapabilityConfig = value
			}
		}
		profiles[profile.Model] = item
	}
	enabled := channel.Enabled == nil || *channel.Enabled
	for _, name := range channel.Models {
		item := profiles[name]
		item.ChannelID = channel.ID
		item.BaseURL = channel.BaseURL
		item.Enabled = enabled
		item.Model = name
		if item.DisplayName == "" {
			item.DisplayName = name
		}
		result = append(result, item)
	}
	return result
}

func FilterLocalChannelModels(items []LocalChannelModel, intent *ModelRequestIntent) []LocalChannelModel {
	var capability string
	if intent != nil {
		capability = normalizeCapability(intent.Capability)
	}
	result := make([]LocalChannelModel, 0, len(items))
	for _, item := range items {
		if !item.Enabled || item.Model == "" || !GenerationModeSupported(item.Capability) {
			continue
		}
		if intent != nil {
			if item.Protocol == "" || (capability != "" && normalizeCapability(item.Capability) != capability) {
				continue
			}
			cm := localSnapshotChannelModel(item)
			matched, err := ChannelModelMatchesIntent(&cm, intent)
			if err != nil || !matched {
				continue
			}
		}
		result = append(result, item)
	}
	return result
}

func localSnapshotChannelModel(item LocalChannelModel) model.ChannelModel {
	cm := model.ChannelModel{ModelKey: item.Model, Capability: item.Capability, Protocol: model.ChannelInterfaceType(item.Protocol), Enabled: true}
	config := item.CapabilityConfig
	if config == nil {
		if defaults := DefaultModelCapabilityConfigForModel(item.Protocol, item.Model); defaults != nil {
			config = defaults
		}
	}
	if config != nil {
		if raw, err := json.Marshal(config); err == nil {
			cm.CapabilityConfigJSON = string(raw)
		}
	}
	return cm
}
