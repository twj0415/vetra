package app

import (
	"context"
	"io"
	"testing"

	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/model"
)

// A connection dropped mid-upload on a single-POST image endpoint proves the
// provider never had the whole request. It must not become the unknown-result
// lock that forbids every retry and sends the user to support.
func TestImageUploadCutOffStaysRetryableThroughRouting(t *testing.T) {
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
		process: func(context.Context, model.Task) (map[string]interface{}, []map[string]interface{}, error) {
			processCalls++
			// The shape generation.DoBinary returns when the upload is cut off.
			return nil, nil, generation.RequestNotSentError{Cause: io.ErrUnexpectedEOF}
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
		t.Fatalf("cut-off upload became an uncertain paid submission: calls=%d err=%v failure=%+v", processCalls, execution.err, failure)
	}
	if attempt.DispatchState != "rejected_no_job" || attempt.FailureCode != "request_not_sent" {
		t.Fatalf("cut-off attempt = %s/%s", attempt.DispatchState, attempt.FailureCode)
	}
	_ = service.terminalCoordinator().handleExecutionFailure(&task, execution.err, false, false)
	stored, err := service.repo.Task(task.ID)
	if err != nil {
		t.Fatal(err)
	}
	output := taskForOutput(*stored)
	if stored.Stage == "submission_unknown" || output.ErrorCode != "request_not_sent" || persistedFailureBlocksRetry(output.Error, stored.Stage) {
		t.Fatalf("persisted cut-off lost unsent evidence: stage=%s code=%s error=%s", stored.Stage, output.ErrorCode, output.Error)
	}
	retried, err := service.RetryTask(task.UserID, task.ID)
	if err != nil || retried.Status != model.TaskStatusQueued {
		t.Fatalf("cut-off task cannot be retried: task=%+v err=%v", retried, err)
	}
	assertImageManualRetryReachesWorker(t, service, retried)
}
