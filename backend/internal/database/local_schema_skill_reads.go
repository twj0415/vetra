package database

import (
	"fmt"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
)

func migrateSkillReads(tx *gorm.DB) error {
	if !tx.Migrator().HasColumn(&model.AssistantTurn{}, "LoadedSkillPinsJSON") {
		return tx.Migrator().AddColumn(&model.AssistantTurn{}, "LoadedSkillPinsJSON")
	}
	return nil
}

func requireSkillReads(db *gorm.DB) error {
	if !db.Migrator().HasColumn(&model.AssistantTurn{}, "LoadedSkillPinsJSON") {
		return fmt.Errorf("技能读取版本记录列缺失")
	}
	return nil
}
