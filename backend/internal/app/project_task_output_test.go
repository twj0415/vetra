package app

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"
	localtask "infinite-canvas/backend/internal/task"
)

func TestProjectOutputDeliveryRecoveryRegistersDownloadedVideo(t *testing.T) {
	service, db := newProjectProductionTestService(t)
	service.dataDir = t.TempDir()
	project, unit := seedProductionProject(t, db)
	shot, err := service.CreateProjectShot("user-1", project.ID, CreateProjectShotRequest{UnitID: unit.ID, Title: "SC.01", Description: "人物抬头", DurationMs: 3000})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	resource := model.Resource{ID: "resource-decrypt-1", UserID: "user-1", Kind: "video", Status: model.ResourceStatusReady, MimeType: "video/mp4", Size: 1024, CreatedAt: now, UpdatedAt: now}
	if err := db.Create(&resource).Error; err != nil {
		t.Fatal(err)
	}
	encryptedKey, err := service.encryptSettingSecret("sk-live")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(encryptedKey, "enc:v1:") {
		t.Fatalf("encrypted key = %q", encryptedKey)
	}
	input, err := json.Marshal(map[string]any{
		"apiKey": encryptedKey,
		"metadata": map[string]any{
			"domainProjectId": project.ID,
			"unitId":          unit.ID,
			"shotId":          shot.ID,
			"artifactType":    "video",
			"role":            "end_frame",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	task := model.Task{
		ID: "task-decrypt-1", UserID: "user-1", ProjectID: project.ID, Type: "canvas_video", Status: model.TaskStatusSucceeded,
		InputJSON: string(input), ResultJSON: `{"mode":"video","video":{"url":"https://example.invalid/generated.mp4"}}`,
		CreatedAt: now, UpdatedAt: now,
	}
	if err := db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	result := model.Result{
		ID: localtask.OutputResultID(task.ID, 0), UserID: task.UserID, TaskID: task.ID, Kind: localtask.ResultKindGenerationOutput,
		Payload: `{"outputIndex":0,"mediaType":"video","resourceId":"resource-decrypt-1"}`,
	}
	if err := db.Create(&result).Error; err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := service.RecoverIncompleteGenerationDeliveries(1); err != nil {
			t.Fatal(err)
		}
	}
	outputs, err := service.generationDeliverer().LoadedOutputs(task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(outputs) != 1 || !localtask.DeliveryComplete(task.ResultJSON, outputs, task.Type) || outputs[0].ResourceID != resource.ID {
		t.Fatalf("recovered delivery = %#v", outputs)
	}
	var artifactCount int64
	if err := db.Table("shot_artifacts").Where("task_id = ?", task.ID).Count(&artifactCount).Error; err != nil || artifactCount != 1 {
		t.Fatalf("artifact count = %d, err = %v", artifactCount, err)
	}
	var stored model.Task
	if err := db.First(&stored, "id = ?", task.ID).Error; err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(stored.InputJSON, "enc:v1:") {
		t.Fatal("stored task input lost ciphertext")
	}
}

func TestRegisterTaskOutputFromTaskStopsWhenDecryptFails(t *testing.T) {
	service, db := newProjectProductionTestService(t)
	project, unit := seedProductionProject(t, db)
	now := time.Now()
	task := model.Task{
		ID: "task-decrypt-fail", UserID: "user-1", ProjectID: project.ID, Type: "canvas_video", Status: model.TaskStatusSucceeded,
		InputJSON:  `{"apiKey":"enc:v1:not-valid","metadata":{"shotId":"missing-shot","domainProjectId":"` + project.ID + `","unitId":"` + unit.ID + `"}}`,
		ResultJSON: `{}`, CreatedAt: now, UpdatedAt: now,
	}
	if err := db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	if err := service.RegisterTaskOutputFromTask(task); err == nil {
		t.Fatal("decrypt failure registered output")
	}
	var count int64
	if err := db.Table("production_task_links").Where("task_id = ?", task.ID).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("link count = %d, err = %v", count, err)
	}
}

func TestRegisterTaskOutputFromTaskSkipsUnsuccessfulTasksWithoutDecrypt(t *testing.T) {
	service, db := newProjectProductionTestService(t)
	now := time.Now()
	task := model.Task{
		ID: "task-running", UserID: "user-1", ProjectID: "project-1", Type: "canvas_video", Status: model.TaskStatusRunning,
		InputJSON: `{"apiKey":"enc:v1:not-valid"}`, ResultJSON: `{}`, CreatedAt: now, UpdatedAt: now,
	}
	if err := db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	if err := service.RegisterTaskOutputFromTask(task); err != nil {
		t.Fatal(err)
	}
}
