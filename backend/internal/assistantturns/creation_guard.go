package assistantturns

import (
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
)

func (s *Service) VerifyOpenCreationTurnInTx(tx *gorm.DB, userID, turnID string) error {
	if tx == nil || userID == "" {
		return errNotFound()
	}
	rec, err := s.lockOpenTurn(tx, userID, turnID, "")
	if err != nil {
		return err
	}
	if rec.BusinessScope().Kind != "creation" {
		return errNotFound()
	}
	var count int64
	if err := tx.Model(&model.CreationConversation{}).Where("user_id = ? AND conversation_id = ? AND deleted = ? AND runtime_kind = ?", userID, rec.ScopeID, false, "durable").Count(&count).Error; err != nil {
		return err
	}
	if count != 1 {
		return errNotFound()
	}
	return nil
}
