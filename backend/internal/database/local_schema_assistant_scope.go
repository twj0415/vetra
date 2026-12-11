package database

import (
	"fmt"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
)

func migrateAssistantCreationScope(tx *gorm.DB) error {
	// Historical workspaces predate these tables; the core migration is already occupied.
	for _, table := range []any{&model.CreationRun{}, &model.CreationSubmission{}} {
		if !tx.Migrator().HasTable(table) {
			if err := tx.Migrator().CreateTable(table); err != nil {
				return err
			}
		}
	}
	for _, field := range []string{"conversation_id", "origin_turn_id"} {
		if err := ensureSQLiteColumn(tx, "creation_runs", field, "TEXT"); err != nil {
			return err
		}
	}
	if err := ensureSQLiteIndex(tx, "creation_runs", "idx_creation_runs_conversation", "CREATE INDEX idx_creation_runs_conversation ON creation_runs(user_id, conversation_id, created_at, id)"); err != nil {
		return err
	}
	for _, field := range []string{"scope_kind", "scope_id", "client_request_id", "request_hash"} {
		if err := ensureSQLiteColumn(tx, "assistant_turns", field, "TEXT"); err != nil {
			return err
		}
	}
	for _, field := range []string{"runtime_kind", "runtime_session_id"} {
		if err := ensureSQLiteColumn(tx, "creation_conversations", field, "TEXT"); err != nil {
			return err
		}
	}
	if err := tx.Exec("UPDATE assistant_turns SET scope_kind = 'canvas', scope_id = canvas_id WHERE scope_kind IS NULL OR scope_kind = ''").Error; err != nil {
		return err
	}
	if err := ensureSQLiteIndex(tx, "assistant_turns", "idx_assistant_turns_scope", "CREATE INDEX idx_assistant_turns_scope ON assistant_turns(user_id, scope_kind, scope_id, created_at, turn_id)"); err != nil {
		return err
	}
	if err := ensureSQLiteIndex(tx, "assistant_turns", "idx_assistant_turns_request", "CREATE UNIQUE INDEX idx_assistant_turns_request ON assistant_turns(user_id, scope_kind, scope_id, client_request_id) WHERE client_request_id IS NOT NULL AND client_request_id <> ''"); err != nil {
		return err
	}
	return requireAssistantCreationScope(tx)
}

func requireAssistantCreationScope(db *gorm.DB) error {
	for table, fields := range map[string][]string{"assistant_turns": {"scope_kind", "scope_id", "client_request_id", "request_hash"}, "creation_conversations": {"runtime_kind", "runtime_session_id"}, "creation_runs": {"conversation_id", "origin_turn_id"}} {
		for _, field := range fields {
			has, err := sqliteHasColumn(db, table, field)
			if err != nil {
				return err
			}
			if !has {
				return fmt.Errorf("创作会话字段 %s.%s 缺失，请启用自动迁移", table, field)
			}
		}
	}
	return nil
}
