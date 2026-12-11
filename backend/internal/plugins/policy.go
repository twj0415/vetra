package plugins

import "strings"

var applicationConfigurationScopes = map[string]string{
	WorkflowRunningHub:  ConfigurationUser,
	EagleAssetConnector: ConfigurationUser,
	PromptOptimizer:     ConfigurationNone,
	PortraitClearance:   ConfigurationNone,
	AIArtCritique:       ConfigurationNone,
	MediaConversion:     ConfigurationNone,
	EditorShell:         ConfigurationNone,
}

func Management(pluginID string, source string) ManagementView {
	origin := OriginOfficial
	if strings.TrimSpace(source) == OriginUploaded {
		origin = OriginUploaded
	} else if configuration, ok := applicationConfigurationScopes[strings.TrimSpace(pluginID)]; ok {
		return ManagementView{
			Origin: OriginOfficial, Kind: KindApplication,
			ActivationScope: ScopeUser, ConfigurationScope: configuration,
		}
	}
	return ManagementView{
		Origin: origin, Kind: KindProtocol,
		ActivationScope: ScopeSystem, ConfigurationScope: ConfigurationSystem,
	}
}

func ManagementFromView(plugin View) ManagementView {
	return Management(plugin.Manifest.ID, plugin.Source)
}

func IsReservedApplication(pluginID string) bool {
	_, reserved := applicationConfigurationScopes[strings.TrimSpace(pluginID)]
	return reserved
}

func IsKnownApplication(pluginID string) bool {
	return IsReservedApplication(pluginID)
}

func IsBuiltInSource(source string) bool {
	switch strings.TrimSpace(source) {
	case "bundled", OriginOfficial, OriginSystem:
		return true
	default:
		return false
	}
}

func KnownIDs(items []View) []string {
	seen := make(map[string]struct{}, len(items)+len(applicationConfigurationScopes))
	ids := make([]string, 0, len(items)+len(applicationConfigurationScopes))
	for id := range applicationConfigurationScopes {
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	for _, item := range items {
		if _, exists := seen[item.Manifest.ID]; exists {
			continue
		}
		seen[item.Manifest.ID] = struct{}{}
		ids = append(ids, item.Manifest.ID)
	}
	return ids
}

func ByID(items []View, pluginID string) (View, bool) {
	for _, item := range items {
		if item.Manifest.ID == pluginID {
			return item, true
		}
	}
	return View{}, false
}
