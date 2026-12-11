package app

import (
	"encoding/json"
	"errors"
	"net/http"
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestAssistantRequestLogRetainsEmptyTruncatedAndProviderFailures(t *testing.T) {
	for _, sample := range []struct {
		code, text, message, logCode, action string
	}{
		{"model_empty_response", "", "本次未返回内容", "model_empty_response", "可手动重试"},
		{"model_output_limit", "", "本次未返回内容", "model_output_limit", "可手动重试"},
		{"model_output_limit", "已有正文", "回复未完成", "model_output_limit", "可手动重试"},
		{"server_error", "", "模型服务暂时不可用", "provider_unavailable", "请稍后重试"},
		{"server_error", "已有正文", "模型服务暂时不可用", "provider_unavailable", "请稍后重试"},
	} {
		t.Run(sample.code+sample.text, func(t *testing.T) {
			svc, canvasID, _ := newAssistantTurnService(t)
			db, err := svc.repo.DB().DB()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = db.Close() })
			const turnID = "abcdabcdabcdabcd"
			const sessionID = "durable:11111111-2222-3333-4444-555555555555"
			if _, err := svc.BeginAssistantTurn("local", canvasID, turnID, AssistantTurnInput{}); err != nil {
				t.Fatal(err)
			}
			if err := svc.assistantTurnsOrInit().BindDurableSession("local", turnID, sessionID, false); err != nil {
				t.Fatal(err)
			}
			input := AssistantRequestLogInput{RequestID: "11111111-2222-3333-4444-555555555555", SessionID: sessionID, Phase: "start", Model: "fixture", Method: "POST", Path: "/v1/chat/completions", UpstreamURL: "https://example.invalid/v1/chat/completions", StartedAt: time.Now()}
			if err := svc.RecordAssistantRequestLog("local", turnID, input); err != nil {
				t.Fatal(err)
			}
			input.Phase, input.Outcome, input.StatusCode = "finish", "failed", 200
			input.ResponseBody, _ = json.Marshal(map[string]any{"text": sample.text, "error": map[string]string{"code": sample.code, "message": sample.message}})
			if err := svc.RecordAssistantRequestLog("local", turnID, input); err != nil {
				t.Fatal(err)
			}
			log, err := svc.repo.APICallLog(input.RequestID)
			if err != nil || log.Status != "failed" || log.StatusCode != 200 || log.ErrorCode != sample.logCode || log.ErrorReason != sample.message || log.ErrorAction != sample.action {
				t.Fatalf("unexpected failure log: %+v, %v", log, err)
			}
			summary, err := svc.AssistantTurnFailureSummary("local", turnID)
			if err != nil || summary == nil || summary.Reason != sample.message || summary.Action != sample.action {
				t.Fatalf("unexpected turn failure summary: %+v, %v", summary, err)
			}
		})
	}
}

func TestAssistantTurnFailureSummaryUsesOnlyLatestTextRequest(t *testing.T) {
	svc, db := requestLogTestService(t)
	start := time.Date(2026, 10, 21, 12, 0, 0, 0, time.UTC)
	logs := []model.ApiCallLog{
		{ID: "older-failure", UserID: "owner", TurnID: "turn-1", Source: "assistant-runtime", Capability: "text", Status: "failed", ErrorReason: "旧错误", ErrorAction: "旧建议", StartedAt: start, CreatedAt: start},
		{ID: "latest-unknown", UserID: "owner", TurnID: "turn-1", Source: "assistant-runtime", Capability: "text", Status: "unknown", ErrorReason: "模型请求结束记录不完整", ErrorAction: "请核对本次对话结果", ProviderErrorMessage: "must not be returned", StartedAt: start.Add(time.Minute), CreatedAt: start.Add(time.Minute)},
		{ID: "other-user", UserID: "another", TurnID: "turn-1", Source: "assistant-runtime", Capability: "text", Status: "failed", ErrorReason: "外部错误", ErrorAction: "外部建议", StartedAt: start.Add(2 * time.Minute), CreatedAt: start.Add(2 * time.Minute)},
		{ID: "other-kind", UserID: "owner", TurnID: "turn-1", Source: "assistant-runtime", Capability: "image", Status: "failed", ErrorReason: "图片错误", ErrorAction: "图片建议", StartedAt: start.Add(2 * time.Minute), CreatedAt: start.Add(2 * time.Minute)},
	}
	if err := db.Create(&logs).Error; err != nil {
		t.Fatal(err)
	}

	summary, err := svc.AssistantTurnFailureSummary("owner", "turn-1")
	if err != nil || summary == nil || summary.Reason != "模型请求结束记录不完整" || summary.Action != "请核对本次对话结果" {
		t.Fatalf("unexpected failure summary: %+v, %v", summary, err)
	}

	success := model.ApiCallLog{ID: "latest-success", UserID: "owner", TurnID: "turn-1", Source: "assistant-runtime", Capability: "text", Status: "succeeded", StartedAt: start.Add(3 * time.Minute), CreatedAt: start.Add(3 * time.Minute)}
	if err := db.Create(&success).Error; err != nil {
		t.Fatal(err)
	}
	if summary, err = svc.AssistantTurnFailureSummary("owner", "turn-1"); err != nil || summary != nil {
		t.Fatalf("previous failure leaked past a successful retry: %+v, %v", summary, err)
	}
}

func requestLogTestService(t *testing.T) (*Service, *gorm.DB) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := db.AutoMigrate(&model.ApiCallLog{}, &model.Task{}); err != nil {
		t.Fatal(err)
	}
	return &Service{repo: repository.New(db)}, db
}

func TestRequestLogBatchDeleteOwnershipAndAtomicity(t *testing.T) {
	svc, db := requestLogTestService(t)
	for _, log := range []model.ApiCallLog{
		{ID: "own-1", UserID: "owner"},
		{ID: "own-2", UserID: "owner"},
		{ID: "foreign", UserID: "other"},
	} {
		if err := db.Create(&log).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, ids := range [][]string{{"own-1", "foreign"}, {"own-1", "missing"}} {
		deleted, err := svc.DeleteRequestLogs("owner", ids)
		var appErr *AppError
		if deleted != 0 || !errors.As(err, &appErr) || appErr.Status != http.StatusNotFound {
			t.Fatalf("unexpected deletion: count=%d err=%v", deleted, err)
		}
		var count int64
		if err := db.Model(&model.ApiCallLog{}).Count(&count).Error; err != nil || count != 3 {
			t.Fatalf("failed batch mutated logs: count=%d err=%v", count, err)
		}
	}
	deleted, err := svc.DeleteRequestLogs("owner", []string{"own-1", "own-2", "own-1"})
	if err != nil || deleted != 2 {
		t.Fatalf("delete count=%d err=%v", deleted, err)
	}
	if _, err := svc.repo.APICallLog("foreign"); err != nil {
		t.Fatalf("foreign log removed: %v", err)
	}
}

func TestRequestLogBatchDeleteProtectsTaskReceipts(t *testing.T) {
	for _, tc := range []struct {
		name string
		task model.Task
		log  model.ApiCallLog
	}{
		{"active", model.Task{Type: "canvas_video", Status: model.TaskStatusRunning}, model.ApiCallLog{}},
		{"unknown image receipt", model.Task{Type: "canvas_image", Status: model.TaskStatusFailed}, model.ApiCallLog{Capability: "image", RequestKind: "create", Method: "POST", StatusCode: 0}},
		{"failed image receipt", model.Task{Type: "canvas_image", Status: model.TaskStatusFailed}, model.ApiCallLog{Capability: "image", RequestKind: "create", Method: "POST", Status: model.ApiCallStatusFailed, StatusCode: 502}},
		{"provider lookup", model.Task{Type: "canvas_video", Status: model.TaskStatusFailed}, model.ApiCallLog{ProviderRequestID: "provider-id"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc, db := requestLogTestService(t)
			tc.task.ID, tc.task.UserID = "task", "owner"
			tc.log.ID, tc.log.UserID, tc.log.TaskID = "protected", "owner", "task"
			if err := db.Create(&tc.task).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Create(&tc.log).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Create(&model.ApiCallLog{ID: "free", UserID: "owner"}).Error; err != nil {
				t.Fatal(err)
			}
			deleted, err := svc.DeleteRequestLogs("owner", []string{"free", "protected"})
			var appErr *AppError
			if deleted != 0 || !errors.As(err, &appErr) || appErr.Status != http.StatusConflict {
				t.Fatalf("protected batch: count=%d err=%v", deleted, err)
			}
			if _, err := svc.repo.APICallLog("free"); err != nil {
				t.Fatalf("partial deletion: %v", err)
			}
		})
	}
}

func TestRequestLogDeleteValidationAndSingleParity(t *testing.T) {
	svc, db := requestLogTestService(t)
	for _, ids := range [][]string{nil, {""}, make([]string, 101)} {
		if _, err := svc.DeleteRequestLogs("owner", ids); err == nil {
			t.Fatal("invalid IDs accepted")
		}
	}
	if _, err := svc.DeleteRequestLogs("", []string{"log"}); err == nil {
		t.Fatal("missing owner accepted")
	}
	task := model.Task{ID: "task", UserID: "owner", Type: "canvas_image", Status: model.TaskStatusSucceeded}
	log := model.ApiCallLog{ID: "log", UserID: "owner", TaskID: task.ID, Capability: "image", RequestKind: "create", Method: "POST"}
	if err := db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&log).Error; err != nil {
		t.Fatal(err)
	}
	if err := svc.DeleteRequestLog("other", log.ID); err == nil {
		t.Fatal("foreign delete accepted")
	}
	if err := svc.DeleteRequestLog("owner", log.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.repo.Task(task.ID); err != nil {
		t.Fatalf("task deleted: %v", err)
	}
}
