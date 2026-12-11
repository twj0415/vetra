package app

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"

	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/model"
)

func TestImageGatewayPreparationFailureDoesNotBecomeUnknownOrResend(t *testing.T) {
	s, db, task, row, _ := imageSubmissionFixture(t, false)
	task.Attempts = 1
	if err := db.Save(&task).Error; err != nil {
		t.Fatal(err)
	}
	calls := 0
	_, _, err := s.sendImageSubmissionWith(context.Background(), task, row, func(req *http.Request, admit func() error) ([]byte, string, error) {
		calls++
		if err := admit(); err != nil {
			return nil, "", err
		}
		return nil, "", generation.RequestPreparationError{Cause: providerHTTPError{StatusCode: 503, Body: `{"error":{"code":"image_reference_upload_failed","metadata":{"submission_state":"not_submitted"}}}`}}
	}, noImageWait)
	var preparation generation.RequestPreparationError
	if !errors.As(err, &preparation) || isImageRecoveryError(err) || calls != 1 {
		t.Fatalf("calls=%d err=%v", calls, err)
	}
	failure := classifyTaskFailure(err)
	if failure.Uncertain || failure.Retryable || !failure.BlocksAutomaticRetry() || failure.Category != generation.CategoryProviderUnavailable || failure.Action != "请稍后重试" {
		t.Fatalf("preparation failure misclassified: %#v", failure)
	}
	attempt, readErr := s.repo.LatestRouteAttempt(task.ID)
	if readErr != nil {
		t.Fatal(readErr)
	}
	s.finishTaskRouteAttempt(attempt, &task, err)
	if attempt.DispatchState != "rejected_no_job" {
		t.Fatalf("dispatch=%s", attempt.DispatchState)
	}
	if retryErr := s.validateImageTaskRetry(&task); retryErr != nil {
		t.Fatalf("confirmed unsent task cannot be retried: %v", retryErr)
	}
	_ = s.terminalCoordinator().handleExecutionFailure(&task, err, false, false)
	stored, readErr := s.repo.Task(task.ID)
	if readErr != nil {
		t.Fatal(readErr)
	}
	output := taskForOutput(*stored)
	if output.Error != failure.UserMessage() || output.ErrorCode != "provider_unavailable" || generation.ClassifyText(output.Error).BlocksManualRetry() || generation.ClassifyText(output.Error).ProviderCode != "image_reference_upload_failed" {
		t.Fatalf("detail lost preparation proof: %+v", output)
	}
	summary := taskSummaryForOutput(*stored)
	if summary.Error != failure.UserMessage() || summary.ErrorCode != "provider_unavailable" {
		t.Fatalf("summary lost preparation proof: %+v", summary)
	}
	retried, retryErr := s.RetryTask(task.UserID, task.ID)
	if retryErr != nil || retried.ID != task.ID || retried.Status != model.TaskStatusQueued {
		t.Fatalf("confirmed unsent task manual retry failed: %+v %v", retried, retryErr)
	}
	if calls != 1 {
		t.Fatalf("manual requeue sent create without worker execution: %d", calls)
	}
	var count int64
	db.Model(&model.ImageSubmission{}).Where("task_id = ?", task.ID).Count(&count)
	if count != 1 {
		t.Fatalf("unexpected extra generation attempt: %d", count)
	}
	assertImageManualRetryReachesWorker(t, s, retried)
}

func TestImageReplayPreflightTimeoutSurvivesRoutingAndPersistence(t *testing.T) {
	service, db, task, row, _ := imageSubmissionFixture(t, false)
	task.Attempts = 1
	if err := db.Save(&task).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Delete(row).Error; err != nil {
		t.Fatal(err)
	}
	attempt, err := service.repo.LatestRouteAttempt(task.ID)
	if err != nil {
		t.Fatal(err)
	}
	processCalls := 0
	executor := &taskRouteExecutor{port: taskRouteServiceAdapter{
		markDispatching: service.markRouteAttemptDispatching,
		process: func(ctx context.Context, current model.Task) (map[string]interface{}, []map[string]interface{}, error) {
			processCalls++
			expired, cancel := context.WithDeadline(ctx, time.Now().Add(-time.Second))
			defer cancel()
			request, err := http.NewRequestWithContext(expired, http.MethodPost, "https://8.8.8.8/v1/images/generations", nil)
			if err != nil {
				return nil, nil, err
			}
			_, _, err = generation.DoBinary(request)
			return nil, nil, err
		},
		refreshState:     service.refreshTaskProviderState,
		finishAttempt:    service.finishTaskRouteAttempt,
		nextAfterFailure: service.nextRouteAttemptAfterFailure,
		writeLog:         service.log,
	}}
	execution, err := executor.execute(context.Background(), &task, attempt)
	if err != nil {
		t.Fatal(err)
	}
	failure := classifyTaskFailure(execution.err)
	if processCalls != 1 || failure.Uncertain || failure.Category != generation.CategoryRequestNotSent || isImageRecoveryError(execution.err) {
		t.Fatalf("preflight became an uncertain paid submission: calls=%d err=%v failure=%+v", processCalls, execution.err, failure)
	}
	if attempt.DispatchState != "rejected_no_job" {
		t.Fatalf("preflight dispatch state = %s", attempt.DispatchState)
	}
	_ = service.terminalCoordinator().handleExecutionFailure(&task, execution.err, false, false)
	stored, err := service.repo.Task(task.ID)
	if err != nil {
		t.Fatal(err)
	}
	output := taskForOutput(*stored)
	if stored.Stage == "submission_unknown" || output.ErrorCode != "request_not_sent" || persistedFailureBlocksRetry(output.Error, stored.Stage) {
		t.Fatalf("persisted preflight lost unsent evidence: stage=%s code=%s error=%s", stored.Stage, output.ErrorCode, output.Error)
	}
	var submissions int64
	if err := db.Model(&model.ImageSubmission{}).Where("task_id = ?", task.ID).Count(&submissions).Error; err != nil || submissions != 0 {
		t.Fatalf("preflight created submission records: count=%d err=%v", submissions, err)
	}
	retried, err := service.RetryTask(task.UserID, task.ID)
	if err != nil || retried.Status != model.TaskStatusQueued {
		t.Fatalf("confirmed unsent task cannot be retried: task=%+v err=%v", retried, err)
	}
	assertImageManualRetryReachesWorker(t, service, retried)
}

func assertImageManualRetryReachesWorker(t *testing.T, s *Service, task *model.Task) {
	t.Helper()
	// Claiming the requeued task increments the cumulative worker attempt count.
	task.Attempts++
	if task.Attempts != 2 || task.RouteRun != 1 {
		t.Fatalf("manual retry lost cumulative attempts or new run: %+v", task)
	}
	attempt, err := s.beginTaskRouteAttempt(task)
	if err != nil || attempt == nil || attempt.RouteRun != 1 || attempt.ID == "image-attempt" {
		t.Fatalf("worker blocked confirmed unsent retry: attempt=%+v err=%v", attempt, err)
	}
	recovered, err := s.beginTaskRouteAttempt(task)
	if err != nil || recovered == nil || recovered.ID != attempt.ID {
		t.Fatalf("worker recovery created another submission: %+v %v", recovered, err)
	}
	calls := 0
	executor := &taskRouteExecutor{port: taskRouteServiceAdapter{
		markDispatching: s.markRouteAttemptDispatching,
		process: func(context.Context, model.Task) (map[string]interface{}, []map[string]interface{}, error) {
			calls++
			return map[string]interface{}{"completed": true}, nil, nil
		},
		refreshState: s.refreshTaskProviderState, finishAttempt: s.finishTaskRouteAttempt,
		nextAfterFailure: s.nextRouteAttemptAfterFailure, writeLog: s.log,
	}}
	result, err := executor.execute(context.Background(), task, attempt)
	if err != nil || result.err != nil || !result.providerSucceeded || calls != 1 {
		t.Fatalf("retry did not reach provider once: calls=%d result=%+v err=%v", calls, result, err)
	}
}

func TestDirectTaskRetryRequiresPreviousUnsentReceipt(t *testing.T) {
	for _, tc := range []struct {
		name, dispatch, providerID string
		run                        int
		missing, allowed           bool
	}{
		{name: "unsent", dispatch: "not_sent", run: 1, allowed: true},
		{name: "rejected", dispatch: "rejected_no_job", run: 1, allowed: true},
		{name: "unknown", dispatch: "submission_unknown", run: 1},
		{name: "accepted", dispatch: "accepted", run: 1},
		{name: "provider-id", dispatch: "rejected_no_job", providerID: "provider-task", run: 1},
		{name: "same-run", dispatch: "rejected_no_job", run: 0},
		{name: "missing-run", dispatch: "rejected_no_job", run: 2},
		{name: "legacy-no-receipt", missing: true, run: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, db, _, _ := creationTestService(t)
			task := model.Task{ID: "retry-task", Attempts: 2, RouteRun: tc.run}
			if !tc.missing {
				previous := model.RouteAttempt{ID: "previous", TaskID: task.ID, DispatchState: tc.dispatch, ProviderRequestID: tc.providerID, StartedAt: time.Now()}
				if err := db.Create(&previous).Error; err != nil {
					t.Fatal(err)
				}
			}
			attempt, err := s.createDirectTaskAttempt(&task)
			if tc.allowed {
				if err != nil || attempt == nil || attempt.DispatchState != "not_sent" {
					t.Fatalf("confirmed unsent retry blocked: %+v %v", attempt, err)
				}
			} else {
				var uncertain routeDispatchUncertainError
				if !errors.As(err, &uncertain) || attempt != nil {
					t.Fatalf("unsafe retry allowed: %+v %v", attempt, err)
				}
			}
		})
	}
}

func TestStoredReferencePreparationRetryStillHonorsUnknownStageAndReceipt(t *testing.T) {
	const message = "参考素材上传失败，本次尚未开始生成。请检查对象存储配置和公开读取权限后重试。"
	for _, state := range []string{"preparation", "unknown-stage", "unknown-receipt"} {
		t.Run(state, func(t *testing.T) {
			s, db, task, row, _ := imageSubmissionFixture(t, false)
			task.Status, task.Error, task.Stage = model.TaskStatusFailed, message, "参考素材上传失败"
			attempt, err := s.repo.LatestRouteAttempt(task.ID)
			if err != nil {
				t.Fatal(err)
			}
			attempt.DispatchState = "rejected_no_job"
			if state == "unknown-stage" {
				task.Stage = "submission_unknown"
			}
			if state == "unknown-receipt" {
				attempt.DispatchState = "submission_unknown"
			}
			if err := db.Save(&task).Error; err != nil {
				t.Fatal(err)
			}
			if err := s.repo.SaveRouteAttempt(attempt); err != nil {
				t.Fatal(err)
			}
			if state == "preparation" {
				// Storage preparation can fail before any model HTTP request exists.
				if err := db.Delete(row).Error; err != nil {
					t.Fatal(err)
				}
			}
			stored, err := s.repo.Task(task.ID)
			if err != nil {
				t.Fatal(err)
			}
			detail, summary := taskForOutput(*stored), taskSummaryForOutput(*stored)
			if state == "unknown-stage" && (!generation.ClassifyText(detail.Error).Uncertain || !generation.ClassifyText(summary.Error).Uncertain) {
				t.Fatalf("unknown stage leaked an unsent display: detail=%+v summary=%+v", detail, summary)
			}
			retried, err := s.RetryTask(task.UserID, task.ID)
			if state == "preparation" {
				if err != nil || retried.Status != model.TaskStatusQueued {
					t.Fatalf("preparation cannot be manually requeued: %+v %v", retried, err)
				}
			} else if err == nil {
				t.Fatalf("%s allowed another model submission", state)
			}
		})
	}
}
