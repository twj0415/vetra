package database

import (
	"fmt"
	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
)

func migrateRequestLogOrigin(tx *gorm.DB) error {
	if !tx.Migrator().HasTable(&model.ApiCallLog{}) {
		if err := tx.Migrator().CreateTable(&model.ApiCallLog{}); err != nil {
			return err
		}
	}
	for _, column := range []string{"origin", "turn_id", "session_id"} {
		if err := ensureSQLiteColumn(tx, "api_call_logs", column, "TEXT"); err != nil {
			return err
		}
	}
	if err := tx.Exec("CREATE INDEX IF NOT EXISTS idx_api_logs_origin ON api_call_logs(origin)").Error; err != nil {
		return err
	}
	// Backfill only origins proved by owned business records; unknown history stays unclassified.
	return tx.Exec(`UPDATE api_call_logs SET origin = (
SELECT CASE
WHEN cr.canvas_id <> '' THEN 'canvas'
WHEN cr.conversation_id <> '' THEN 'creation'
WHEN EXISTS (SELECT 1 FROM canvas_projects c WHERE c.id = t.project_id AND c.user_id = t.user_id) THEN 'canvas'
WHEN t.project_id <> '' THEN 'project'
ELSE NULL END
FROM tasks t
LEFT JOIN creation_submissions cs ON cs.id = t.creation_submission_id AND cs.user_id = t.user_id
LEFT JOIN creation_runs cr ON cr.id = cs.run_id AND cr.user_id = t.user_id
WHERE t.id = api_call_logs.task_id AND t.user_id = api_call_logs.user_id
) WHERE COALESCE(origin, '') = ''`).Error
}

func requireRequestLogOrigin(db *gorm.DB) error {
	for _, column := range []string{"origin", "turn_id", "session_id"} {
		if !db.Migrator().HasColumn("api_call_logs", column) {
			return fmt.Errorf("request log schema missing api_call_logs.%s", column)
		}
	}
	if !db.Migrator().HasIndex("api_call_logs", "idx_api_logs_origin") {
		return fmt.Errorf("request log schema missing origin index")
	}
	return nil
}
