package app

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
	localtask "infinite-canvas/backend/internal/task"
)

func creationOutputFixture(t *testing.T) (*Service, *gorm.DB, string, string, model.Task) {
	t.Helper()
	s, db, runID, guard := creationTestService(t)
	item := prepareApprovedCreation(t, s, runID, guard)
	now := time.Now()
	task := model.Task{ID: "creation-output-task", UserID: "user", Type: "canvas_image", Status: model.TaskStatusSucceeded, CreationSubmissionID: &item.ID, InputJSON: `{}`, ResultJSON: `{"images":[{"resourceId":"creation-resource-0"},{"resourceId":"creation-resource-1"}]}`, CreatedAt: now, UpdatedAt: now, CompletedAt: &now}
	if err := db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.CreationSubmission{}).Where("id = ?", item.ID).Update("task_id", task.ID).Error; err != nil {
		t.Fatal(err)
	}
	for index := 0; index < 2; index++ {
		resource := model.Resource{ID: fmt.Sprintf("creation-resource-%d", index), UserID: "user", Kind: "image", Status: model.ResourceStatusReady, CreatedAt: now, UpdatedAt: now}
		if err := db.Create(&resource).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := s.DeliverSucceededTask(task); err != nil {
		t.Fatal(err)
	}
	return s, db, runID, item.ID, task
}

func TestCreationOutputRemovalIsDurableAndIdempotent(t *testing.T) {
	s, db, runID, submissionID, task := creationOutputFixture(t)
	before, err := s.GetCreationRun("user", runID)
	if err != nil {
		t.Fatal(err)
	}
	var stale repository.GenerationDeliveryItem
	if err := db.First(&stale.Result, "id = ?", localtask.OutputResultID(task.ID, 0)).Error; err != nil {
		t.Fatal(err)
	}
	stale.Asset = &model.Asset{}
	if err := db.First(stale.Asset, "id = ?", localtask.MaterializedAssetID(task.ID, 0)).Error; err != nil {
		t.Fatal(err)
	}
	removed, err := s.RemoveCreationOutput("user", runID, submissionID, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(removed.Outputs) != 2 || !removed.Outputs[0].Removed || removed.Outputs[0].ResourceID != "" || removed.Outputs[0].MaterializedAssetID != "" || removed.Outputs[1].Removed || removed.ResultState != localtask.ResultStateReady {
		t.Fatalf("unexpected removal projection: %#v", removed)
	}
	if err := s.repo.UpsertGenerationDelivery([]repository.GenerationDeliveryItem{stale}); err != nil {
		t.Fatal(err)
	}
	if err := s.DeliverSucceededTask(task); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RemoveCreationOutput("user", runID, submissionID, 0); err != nil {
		t.Fatal(err)
	}
	after, err := s.GetCreationRun("user", runID)
	if err != nil {
		t.Fatal(err)
	}
	if after.Run.Revision != before.Run.Revision+1 || !after.Submissions[0].Task.Outputs[0].Removed {
		t.Fatalf("removal was repeated or lost on reload: %#v", after)
	}
	var count int64
	if err := db.Model(&model.Asset{}).Where("id = ?", stale.Asset.ID).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("removed asset recreated: count=%d err=%v", count, err)
	}
	if err := db.Model(&model.Asset{}).Where("id = ?", localtask.MaterializedAssetID(task.ID, 1)).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("other output removed: count=%d err=%v", count, err)
	}
	if err := db.Model(&model.Resource{}).Count(&count).Error; err != nil || count != 2 {
		t.Fatalf("audit resource removed: count=%d err=%v", count, err)
	}
	var stored model.Task
	if err := db.First(&stored, "id = ?", task.ID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.ResultJSON != task.ResultJSON {
		t.Fatal("supplier receipt changed")
	}
}

func TestCreationOutputRemovalRejectsForeignReferencedAndUnsettledItems(t *testing.T) {
	s, db, runID, submissionID, task := creationOutputFixture(t)
	if _, err := s.RemoveCreationOutput("other-user", runID, submissionID, 0); err == nil {
		t.Fatal("foreign removal accepted")
	}
	if _, err := s.RemoveCreationOutput("user", runID, submissionID, -1); err == nil {
		t.Fatal("invalid index accepted")
	}
	if _, err := s.RemoveCreationOutput("user", runID, submissionID, 2); err == nil {
		t.Fatal("missing index accepted")
	}
	reference := model.Task{ID: "referencing-task", UserID: "user", Type: "canvas_image", Status: model.TaskStatusSucceeded, InputJSON: `{"referenceUrls":["resource:creation-resource-0"]}`, ResultJSON: `{}`}
	if err := db.Create(&reference).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.RemoveCreationOutput("user", runID, submissionID, 0); err == nil || !strings.Contains(err.Error(), "引用") {
		t.Fatalf("reference not protected: %v", err)
	}
	if err := db.Model(&model.Task{}).Where("id = ?", task.ID).Update("status", model.TaskStatusRunning).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.RemoveCreationOutput("user", runID, submissionID, 1); err == nil {
		t.Fatal("running task removal accepted")
	}
}

func TestCreationOutputRemovalRollsBackAssetAndReceiptTogether(t *testing.T) {
	s, db, runID, submissionID, task := creationOutputFixture(t)
	if err := db.Exec(`CREATE TRIGGER reject_output_removal BEFORE UPDATE ON results WHEN NEW.kind = 'generation_output' BEGIN SELECT RAISE(ABORT, 'forced receipt failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.RemoveCreationOutput("user", runID, submissionID, 0); err == nil {
		t.Fatal("forced write failure not returned")
	}
	var asset model.Asset
	if err := db.First(&asset, "id = ?", localtask.MaterializedAssetID(task.ID, 0)).Error; err != nil {
		t.Fatalf("asset deletion not rolled back: %v", err)
	}
	reloaded, err := s.Task("user", task.ID)
	if err != nil || reloaded.Outputs[0].Removed {
		t.Fatalf("receipt unexpectedly removed: %#v err=%v", reloaded, err)
	}
}

func TestCreationOutputRemovalSurvivesCorruptSiblingRecovery(t *testing.T) {
	s, db, runID, submissionID, task := creationOutputFixture(t)
	if err := db.Model(&model.Result{}).Where("id = ?", localtask.OutputResultID(task.ID, 1)).Update("payload", "{").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.RemoveCreationOutput("user", runID, submissionID, 0); err != nil {
		t.Fatalf("corrupt sibling blocked removal: %v", err)
	}
	reloaded, err := s.Task("user", task.ID)
	if err != nil || len(reloaded.Outputs) != 2 || !reloaded.Outputs[0].Removed || reloaded.ResultState != localtask.ResultStateFailedRetryable {
		t.Fatalf("removal lost before recovery: %#v err=%v", reloaded, err)
	}
	if err := s.DeliverSucceededTask(task); err != nil {
		t.Fatal(err)
	}
	reloaded, err = s.Task("user", task.ID)
	if err != nil || len(reloaded.Outputs) != 2 || !reloaded.Outputs[0].Removed || reloaded.Outputs[1].MaterializedAssetID == "" || reloaded.ResultState != localtask.ResultStateReady {
		t.Fatalf("recovery changed removal or lost sibling: %#v err=%v", reloaded, err)
	}
	var count int64
	if err := db.Model(&model.Asset{}).Where("id = ?", localtask.MaterializedAssetID(task.ID, 0)).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("recovery recreated removed asset: count=%d err=%v", count, err)
	}
}
