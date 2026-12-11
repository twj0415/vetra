package app

import (
	"encoding/json"
	"infinite-canvas/backend/internal/assistantturns"
)

// ResolveAssistantScope validates the real owner before creating a host identity.
func (s *Service) ResolveAssistantScope(userID string, scope assistantturns.BusinessScope) (json.RawMessage, string, error) {
	if !scope.Valid() {
		return nil, "", BadAuthRequest("助手业务范围无效")
	}
	if scope.Kind == "canvas" {
		raw, err := s.UserCanvasProject(userID, scope.ID)
		return raw, scope.RuntimeKey(userID), err
	}
	row, err := s.repo.CreationConversation(nil, userID, scope.ID)
	if err != nil || row.Deleted || row.RuntimeKind != "durable" {
		return nil, "", BadAuthRequest("创作对话不存在或不属于当前工作区")
	}
	return nil, scope.RuntimeKey(userID), nil
}
