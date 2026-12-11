package assistantturns

import (
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
)

func (s *Service) creationContext(rec Record) ([]string, []string, error) {
	var rows []model.AssistantTurn
	err := s.store.DB().Select("referenced_asset_ids").Where("user_id = ? AND scope_kind = ? AND scope_id = ? AND undone = ?", rec.UserID, "creation", rec.ScopeID, false).Order("created_at DESC").Limit(64).Find(&rows).Error
	if err != nil {
		return nil, nil, err
	}
	ids := []string{}
	for _, row := range rows {
		refs, decodeErr := decodeStringList(row.ReferencedAssetIDs)
		if decodeErr != nil {
			return nil, nil, decodeErr
		}
		ids = append(ids, refs...)
	}
	tasks, err := repository.New(s.store.DB()).ChatCreationTaskIDs(rec.UserID, rec.ScopeID)
	return uniqueSorted(ids), tasks, err
}
