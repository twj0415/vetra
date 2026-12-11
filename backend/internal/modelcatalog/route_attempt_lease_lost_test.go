package modelcatalog

import (
	"testing"

	"infinite-canvas/backend/internal/model"
)

// TestDecideExistingAttemptSubmissionUnknownWithoutSend 验证租约失效导致的 submission_unknown 可以重试
func TestDecideExistingAttemptSubmissionUnknownWithoutSend(t *testing.T) {
	task := &model.Task{Type: "canvas_image", LogicalModelID: "lm"}
	
	// 场景1: submission_unknown 但无提交记录 → 允许重试(租约失效场景)
	unknown := []model.RouteAttempt{{ID: "attempt-1", DispatchState: "submission_unknown"}}
	decision := DecideExistingAttempt(task, unknown, ImageSubmissionView{})
	if decision.Action != AttemptReuse {
		t.Fatalf("submission_unknown without submission should allow reuse, got action=%d (expected %d=AttemptReuse)", decision.Action, AttemptReuse)
	}
	
	// 场景2: submission_unknown 且有提交记录但 send_count = 0 → 允许重试
	decision = DecideExistingAttempt(task, unknown, ImageSubmissionView{Found: true, SendCount: 0})
	if decision.Action != AttemptReuse {
		t.Fatalf("submission_unknown with send_count=0 should allow reuse, got action=%d (expected %d=AttemptReuse)", decision.Action, AttemptReuse)
	}
	
	// 场景3: submission_unknown 且 send_count > 0 → 拒绝重试(真实不确定)
	decision = DecideExistingAttempt(task, unknown, ImageSubmissionView{Found: true, SendCount: 1})
	if decision.Action != AttemptUncertain {
		t.Fatalf("submission_unknown with send_count>0 should be uncertain, got action=%d (expected %d=AttemptUncertain)", decision.Action, AttemptUncertain)
	}
	if decision.Error == nil {
		t.Fatal("uncertain decision should have error")
	}
	
	// 场景4: submission_unknown 但有 provider_request_id → 可恢复
	unknownWithID := []model.RouteAttempt{{DispatchState: "submission_unknown", ProviderRequestID: "upstream-123"}}
	decision = DecideExistingAttempt(task, unknownWithID, ImageSubmissionView{})
	if decision.Action != AttemptReuseAccepted {
		t.Fatalf("submission_unknown with provider_request_id should be reusable, got action=%d (expected %d=AttemptReuseAccepted)", decision.Action, AttemptReuseAccepted)
	}
}

// TestDecideExistingAttemptNonImageSubmissionUnknown 验证非图片任务的 submission_unknown 行为
func TestDecideExistingAttemptNonImageSubmissionUnknown(t *testing.T) {
	textTask := &model.Task{Type: "canvas_text", LogicalModelID: "lm"}
	unknown := []model.RouteAttempt{{DispatchState: "submission_unknown"}}
	
	// 非图片任务无提交记录检查机制,保持允许重试(与图片逻辑一致)
	decision := DecideExistingAttempt(textTask, unknown, ImageSubmissionView{})
	if decision.Action != AttemptReuse {
		t.Fatalf("text task submission_unknown should allow reuse, got action=%d (expected %d=AttemptReuse)", decision.Action, AttemptReuse)
	}
}
