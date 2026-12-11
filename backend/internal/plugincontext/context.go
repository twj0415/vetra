package plugincontext

import (
	"encoding/json"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/protocol"
	"infinite-canvas/backend/internal/repository"
	"sort"
)

type Professional struct {
	PluginID     string   `json:"pluginId"`
	Version      string   `json:"version"`
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Features     []string `json:"features"`
	Instructions string   `json:"instructions,omitempty"`
}
type committedPlugin struct {
	ID       string            `json:"id"`
	Manifest protocol.Manifest `json:"manifest"`
	Source   string            `json:"source"`
}

type Snapshot struct {
	Professionals []Professional `json:"professionals"`
	PluginIDs     []string       `json:"pluginIds"`
}

// Read the committed registry, never a manifest supplied by the model or browser.
func Current(repo *repository.Repository, user string) (Snapshot, error) {
	state := Snapshot{}
	state.Professionals = []Professional{}
	state.PluginIDs = []string{}
	setting, err := repo.LookupSystemSetting("plugin_registry")
	if err != nil {
		return Snapshot{}, err
	}
	if setting == nil {
		return state, nil
	}
	var records []committedPlugin
	if err = json.Unmarshal([]byte(setting.ValueJSON), &records); err != nil {
		return Snapshot{}, invalid("专业插件注册配置无效")
	}
	sort.Slice(records, func(i, j int) bool { return records[i].ID < records[j].ID })
	byID := map[string]committedPlugin{}
	enabledIDs := map[string]bool{}
	for _, record := range records {
		m := record.Manifest
		enabled := m.Metadata.Enabled
		if record.ID != m.Metadata.ID {
			return Snapshot{}, invalid("插件标识与注册信息冲突")
		}
		platform, err := repo.PluginPlatformState(record.ID)
		if err != nil {
			return Snapshot{}, err
		}
		if platform != nil {
			enabled = enabled && platform.Available
		}
		userEnabled := true
		switch record.ID {
		case "ai-art-critique", "media-conversion", "runninghub-workflow-provider", "prompt-optimizer", "portrait-clearance", "eagle-asset-connector", "editor-shell":
			if record.Source != "uploaded" {
				userState, err := repo.UserPluginState(user, record.ID)
				if err != nil {
					return Snapshot{}, err
				}
				userEnabled = userState != nil && userState.Enabled
				if userState == nil && (record.ID == "runninghub-workflow-provider" || record.ID == "media-conversion" || record.ID == "prompt-optimizer") {
					userEnabled = m.Metadata.Enabled
				}
			}
		}
		if _, duplicate := byID[record.ID]; duplicate {
			return Snapshot{}, invalid("插件注册标识重复")
		}
		byID[record.ID] = record
		enabledIDs[record.ID] = enabled && userEnabled
	}
	resolved, visiting := map[string]bool{}, map[string]bool{}
	var available func(string) bool
	available = func(id string) bool {
		if value, ok := resolved[id]; ok {
			return value
		}
		if !enabledIDs[id] || visiting[id] {
			return false
		}
		visiting[id] = true
		valid := true
		for _, dependency := range byID[id].Manifest.Contributes.Dependencies {
			parent, exists := byID[dependency.ID]
			if !exists || parent.Manifest.Metadata.Version != dependency.Version || !available(dependency.ID) {
				valid = false
				break
			}
		}
		visiting[id] = false
		resolved[id] = valid
		return valid
	}
	for _, record := range records {
		m := record.Manifest
		if !available(record.ID) {
			continue
		}
		state.PluginIDs = append(state.PluginIDs, record.ID)
		for _, contribution := range m.Contributes.Professional {
			state.Professionals = append(state.Professionals, Professional{record.ID, m.Metadata.Version, contribution.ID, contribution.Name, contribution.Features, contribution.Instructions})
		}
	}
	return state, nil
}

func invalid(message string) error {
	return &kernel.AppError{Status: 409, Code: 409, Reason: "plugin_registry_invalid", Message: message}
}
