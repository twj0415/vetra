package repository

import (
	"testing"
	"time"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
)

// 结构化失败随终态一起写入，读回保持原样；重试后清空，不残留上一次的归类。
func TestTaskStructuredFailureRoundTripAndRetry(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err = db.AutoMigrate(&model.Task{}, &model.TaskTextDelta{}); err != nil {
		t.Fatal(err)
	}
	task := &model.Task{ID: "structured-failure", UserID: "user", Status: model.TaskStatusRunning}
	if err = db.Create(task).Error; err != nil {
		t.Fatal(err)
	}
	r := New(db)
	failure := &model.TaskFailure{Version: 1, Category: "moderation_output", Basis: "keyword", ProviderCode: "GPT_IMAGE_UPSTREAM_ERROR", ProviderMessage: "生成的图片可能违反了内容政策", HTTPStatus: 400}
	updated, err := r.UpdateTaskTerminalFailure(task.ID, "", model.TaskStatusRunning, model.TaskStatusFailed, "任务失败", "生成结果未通过内容安全审核。", time.Now(), failure)
	if err != nil || !updated {
		t.Fatalf("update: %v %v", updated, err)
	}
	loaded, err := r.Task(task.ID)
	if err != nil || loaded.Failure == nil || *loaded.Failure != *failure {
		t.Fatalf("readback: %+v %v", loaded.Failure, err)
	}
	retried, err := r.RetryTask("user", loaded, 10)
	if err != nil || retried.Failure != nil {
		t.Fatalf("retry kept stale failure: %+v %v", retried.Failure, err)
	}
	reloaded, err := r.Task(task.ID)
	if err != nil || reloaded.Failure != nil {
		t.Fatalf("retry did not clear failure column: %+v %v", reloaded.Failure, err)
	}
}
