package database

import (
	"fmt"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
)

func migrateProfessionalSkills(tx *gorm.DB) error {
	for _, column := range []string{"ManagedBy", "PluginID", "PluginVersion", "PluginSkillID", "OriginSkillID"} {
		if !tx.Migrator().HasColumn(&model.Skill{}, column) {
			if err := tx.Migrator().AddColumn(&model.Skill{}, column); err != nil {
				return err
			}
		}
	}
	if !tx.Migrator().HasColumn(&model.UserSkillPreference{}, "Disabled") {
		if err := tx.Migrator().AddColumn(&model.UserSkillPreference{}, "Disabled"); err != nil {
			return err
		}
	}
	return requireProfessionalSkills(tx)
}
func requireProfessionalSkills(db *gorm.DB) error {
	for _, column := range []string{"ManagedBy", "PluginID", "PluginVersion", "PluginSkillID", "OriginSkillID"} {
		if !db.Migrator().HasColumn(&model.Skill{}, column) {
			return fmt.Errorf("配套技能列缺失: %s", column)
		}
	}
	if !db.Migrator().HasColumn(&model.UserSkillPreference{}, "Disabled") {
		return fmt.Errorf("技能停用列缺失")
	}
	return nil
}
