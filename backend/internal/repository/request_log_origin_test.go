package repository

import (
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
	"testing"
)

func TestRequestLogTaskOriginUsesOwnedBusinessBindings(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := db.DB()
	defer raw.Close()
	raw.SetMaxOpenConns(1)
	if err := db.AutoMigrate(&model.Task{}, &model.CreationRun{}, &model.CreationSubmission{}, &model.CanvasProject{}); err != nil {
		t.Fatal(err)
	}
	for _, statement := range []string{
		"INSERT INTO canvas_projects (id,user_id) VALUES ('canvas','owner')",
		"INSERT INTO creation_runs (id,user_id,canvas_id,conversation_id) VALUES ('canvas-run','owner','canvas',''),('creation-run','owner','','chat')",
		"INSERT INTO creation_submissions (id,user_id,run_id,item_key) VALUES ('canvas-submit','owner','canvas-run','one'),('creation-submit','owner','creation-run','two')",
		"INSERT INTO tasks (id,user_id,project_id,creation_submission_id) VALUES ('direct-canvas','owner','canvas',NULL),('agent-canvas','owner','','canvas-submit'),('creation','owner','','creation-submit'),('project','owner','project',NULL),('unknown','owner','',NULL)",
	} {
		if err := db.Exec(statement).Error; err != nil {
			t.Fatal(err)
		}
	}
	repo := New(db)
	for id, want := range map[string]string{"direct-canvas": "canvas", "agent-canvas": "canvas", "creation": "creation", "project": "project", "unknown": ""} {
		got, err := repo.RequestLogTaskOrigin("owner", id)
		if err != nil || got != want {
			t.Fatalf("%s got %q want %q err %v", id, got, want, err)
		}
	}
	if _, err := repo.RequestLogTaskOrigin("other", "creation"); err == nil {
		t.Fatal("foreign task origin exposed")
	}
}
