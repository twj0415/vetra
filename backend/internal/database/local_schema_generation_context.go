package database

import (
	"fmt"

	"gorm.io/gorm"
)

func migrateGenerationContext(tx *gorm.DB) error {
	if err := ensureSQLiteColumn(tx, "assistant_turns", "context_json", "TEXT"); err != nil {
		return err
	}
	return requireGenerationContext(tx)
}

func requireGenerationContext(db *gorm.DB) error {
	has, err := sqliteHasColumn(db, "assistant_turns", "context_json")
	if err != nil {
		return err
	}
	if !has {
		return fmt.Errorf("本地助手轮次表缺失 context_json，请启用自动迁移")
	}
	return nil
}
