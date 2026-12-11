package app

import (
	"gorm.io/gorm"
)

func (s *Service) VerifyOpenCreationTurnInTx(tx *gorm.DB, userID, turnID string) error {
	return s.assistantTurnsOrInit().VerifyOpenCreationTurnInTx(tx, userID, turnID)
}
