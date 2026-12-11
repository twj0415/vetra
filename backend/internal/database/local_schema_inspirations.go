package database

import (
	"fmt"

	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
)

func migrateInspirations(tx *gorm.DB) error {
	return tx.AutoMigrate(&model.Inspiration{})
}

func requireInspirations(db *gorm.DB) error {
	if !db.Migrator().HasTable(&model.Inspiration{}) {
		return fmt.Errorf("本地灵感作品表缺失")
	}
	return nil
}
