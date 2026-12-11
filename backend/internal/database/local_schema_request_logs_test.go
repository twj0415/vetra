package database

import (
	"errors"
	"infinite-canvas/backend/internal/model"
	"path/filepath"
	"testing"

	"gorm.io/gorm"
)

func TestRequestLogFailureDetailsMigrationFromV20(t *testing.T) {
	db, err := Open(Config{Driver: "sqlite", DSN: filepath.Join(t.TempDir(), "failure-details.db")})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := db.DB()
	defer raw.Close()
	stop := errors.New("stop before v21")
	if err := migrateLocalSchema(db, func(version int64) error {
		if version == 21 {
			return stop
		}
		return nil
	}); !errors.Is(err, stop) {
		t.Fatalf("prepare v20: %v", err)
	}
	for _, column := range requestLogFailureColumns {
		if err := db.Exec("ALTER TABLE api_call_logs DROP COLUMN " + column).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Exec("INSERT INTO api_call_logs (id,user_id,error_code,error) VALUES ('old','owner','legacy','历史错误')").Error; err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := MigrateLocalSchema(db); err != nil {
			t.Fatal(err)
		}
	}
	if err := RequireLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	var old model.ApiCallLog
	if err := db.First(&old, "id = ?", "old").Error; err != nil || old.Error != "历史错误" || old.ErrorCode != "legacy" || old.ProviderErrorMessage != "" || old.ErrorReason != "" {
		t.Fatalf("historical log changed: %+v %v", old, err)
	}
	if err := db.Transaction(func(tx *gorm.DB) error { return migrateRequestLogFailureDetails(tx) }); err != nil {
		t.Fatal(err)
	}
}

func TestRequestLogOriginMigrationPreservesOwnedBindings(t *testing.T) {
	db, err := Open(Config{Driver: "sqlite", DSN: filepath.Join(t.TempDir(), "logs.db")})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := db.DB()
	defer raw.Close()
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	statements := []string{
		"DELETE FROM local_schema_migrations WHERE version >= 20",
		"INSERT INTO canvas_projects (id,user_id) VALUES ('canvas','owner')",
		"INSERT INTO creation_runs (id,user_id,canvas_id,conversation_id) VALUES ('canvas-run','owner','canvas',''),('creation-run','owner','','conversation')",
		"INSERT INTO creation_submissions (id,user_id,run_id,item_key) VALUES ('canvas-submit','owner','canvas-run','one'),('creation-submit','owner','creation-run','two')",
		"INSERT INTO tasks (id,user_id,project_id,creation_submission_id) VALUES ('canvas-task','owner','canvas',NULL),('canvas-agent-task','owner','','canvas-submit'),('creation-task','owner','','creation-submit'),('project-task','owner','project',NULL),('unknown-task','owner','',NULL)",
		"INSERT INTO api_call_logs (id,user_id,task_id) VALUES ('canvas-log','owner','canvas-task'),('canvas-agent-log','owner','canvas-agent-task'),('creation-log','owner','creation-task'),('project-log','owner','project-task'),('unknown-log','owner','unknown-task'),('foreign-log','other','creation-task')",
	}
	for _, statement := range statements {
		if err := db.Exec(statement).Error; err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		if err := MigrateLocalSchema(db); err != nil {
			t.Fatal(err)
		}
	}
	for id, want := range map[string]string{"canvas-log": "canvas", "canvas-agent-log": "canvas", "creation-log": "creation", "project-log": "project", "unknown-log": "", "foreign-log": ""} {
		var item model.ApiCallLog
		if err := db.First(&item, "id = ?", id).Error; err != nil || item.Origin != want {
			t.Fatalf("%s origin=%q want=%q err=%v", id, item.Origin, want, err)
		}
	}
	if err := RequireLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("DROP INDEX idx_api_logs_origin").Error; err != nil {
		t.Fatal(err)
	}
	if err := RequireLocalSchema(db); err == nil {
		t.Fatal("missing origin index accepted")
	}
}
