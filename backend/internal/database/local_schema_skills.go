package database

import (
	"fmt"
	"strings"

	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
)

func migrateUserSkillPreferences(tx *gorm.DB) error {
	return tx.AutoMigrate(&model.UserSkillPreference{})
}

func requireUserSkillPreferences(db *gorm.DB) error {
	for _, column := range []string{"user_id", "skill_id", "enabled", "updated_at"} {
		has, err := sqliteHasColumn(db, "user_skill_preferences", column)
		if err != nil {
			return err
		}
		if !has {
			return fmt.Errorf("本地常用技能结构缺失列 %s", column)
		}
	}
	return requireSQLitePrimaryKey(db, "user_skill_preferences", []string{"user_id", "skill_id"})
}

// Skill content, package versions and assistant pins survive retirement of the marketplace.
func migrateLocalSkills(tx *gorm.DB) error {
	for _, table := range []any{&model.Skill{}, &model.SkillVersion{}, &model.SkillFile{}} {
		if !tx.Migrator().HasTable(table) {
			if err := tx.Migrator().CreateTable(table); err != nil {
				return err
			}
		}
	}
	if tx.Migrator().HasTable("skills") {
		// Older bundled entries used a numeric source instead of source_type.
		if tx.Migrator().HasColumn("skills", "source") {
			if err := tx.Exec("UPDATE skills SET source_type = 'builtin' WHERE source <> 1 AND (source_type = '' OR source_type IS NULL)").Error; err != nil {
				return err
			}
		}
		columns := []string{"author_name", "author_avatar_url", "sync_status", "sync_error", "auto_update", "last_checked_at", "last_synced_at", "source", "sort_weight", "is_private", "markdown_url", "showcase_media_json", "extra_info", "initial_like_count", "initial_added_count"}
		if err := dropLocalSkillColumns(tx, "skills", columns); err != nil {
			return err
		}
	}
	return tx.Migrator().DropTable("user_skill_states")
}

func ensureGitHubSkillSource(tx *gorm.DB) error {
	if tx.Migrator().HasTable("skills") {
		for _, column := range []string{"source_url", "source_ref", "source_subdir", "source_commit"} {
			if !tx.Migrator().HasColumn("skills", column) {
				if err := tx.Exec("ALTER TABLE skills ADD COLUMN " + column + " TEXT").Error; err != nil {
					return err
				}
			}
		}
	}
	if tx.Migrator().HasTable("skill_versions") && !tx.Migrator().HasColumn("skill_versions", "source_commit") {
		if err := tx.Exec("ALTER TABLE skill_versions ADD COLUMN source_commit TEXT").Error; err != nil {
			return err
		}
	}
	return nil
}

func dropLocalSkillColumns(tx *gorm.DB, table string, columns []string) error {
	// Remove obsolete indexes before SQLite drops the columns they reference.
	var indexes []struct{ Name string }
	if err := tx.Raw("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL", table).Scan(&indexes).Error; err != nil {
		return err
	}
	for _, index := range indexes {
		var fields []struct{ Name string }
		if err := tx.Raw(fmt.Sprintf(`PRAGMA index_info("%s")`, strings.ReplaceAll(index.Name, `"`, `""`))).Scan(&fields).Error; err != nil {
			return err
		}
		obsolete := false
		for _, field := range fields {
			for _, column := range columns {
				if field.Name == column {
					obsolete = true
				}
			}
		}
		if obsolete {
			if err := tx.Exec(fmt.Sprintf(`DROP INDEX "%s"`, strings.ReplaceAll(index.Name, `"`, `""`))).Error; err != nil {
				return err
			}
		}
	}
	for _, column := range columns {
		has, err := sqliteHasColumn(tx, table, column)
		if err != nil {
			return err
		}
		if has {
			if err := tx.Exec(fmt.Sprintf("ALTER TABLE %s DROP COLUMN %s", table, column)).Error; err != nil {
				return err
			}
		}
	}
	return nil
}
