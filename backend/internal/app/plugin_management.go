package app

import (
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/plugins"
)

func (s *Service) Plugins() []PluginView {
	return s.pluginDomain().List()
}

func (s *Service) PluginsForUser(actor *model.User) ([]PluginView, error) {
	if actor != nil && actor.Role == model.UserRoleAdmin {
		return s.Plugins(), nil
	}
	visible, err := s.FeatureEnabled(FeatureSystemPlugins)
	if err != nil {
		return nil, err
	}
	return s.pluginDomain().ForUser(actor, visible), nil
}

func (s *Service) PluginStatesForUser(actor *model.User) (map[string]plugins.StateView, error) {
	return s.pluginDomain().StatesForUser(actor)
}

func (s *Service) SetUserPluginEnabled(actor *model.User, pluginID string, enabled bool) (plugins.StateView, error) {
	state, err := s.pluginDomain().SetUserEnabled(actor, pluginID, enabled)
	return state, mapPluginAccessError(err)
}

func (s *Service) AdminPluginStates(actor *model.User) (map[string]plugins.AdminStateView, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	return s.pluginDomain().AdminStates(actor)
}

func (s *Service) SetPluginPlatformAvailability(actor *model.User, pluginID string, available bool) (plugins.AdminStateView, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return plugins.AdminStateView{}, err
	}
	state, policy, err := s.pluginDomain().SetPlatformAvailability(actor, pluginID, available)
	if err != nil {
		return plugins.AdminStateView{}, mapPluginAccessError(err)
	}
	details := map[string]any{
		"available": available,
		"kind":      policy.Kind,
		"origin":    policy.Origin,
	}
	if err := s.appendAdminAudit(actor, "plugin.availability.update", "plugin", pluginID, "更新插件平台可用状态", details); err != nil {
		return plugins.AdminStateView{}, err
	}
	return state, nil
}

func (s *Service) RequirePluginForUser(userID string, pluginID string) error {
	return mapPluginAccessError(s.pluginDomain().RequireForUser(userID, pluginID))
}
