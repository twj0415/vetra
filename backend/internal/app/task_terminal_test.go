package app

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
)

type taskTerminalRepositoryStub struct {
	task             *model.Task
	taskError        error
	terminalCalls    int
	terminalError    error
	terminalConflict bool
}

func (r *taskTerminalRepositoryStub) Task(string) (*model.Task, error) {
	if r.taskError != nil {
		return nil, r.taskError
	}
	if r.task == nil {
		return nil, errors.New("task not found")
	}
	copy := *r.task
	return &copy, nil
}

func (r *taskTerminalRepositoryStub) UpdateTaskTerminalFailure(id string, owner string, expected model.TaskStatus, status model.TaskStatus, stage string, errorText string, completedAt time.Time, failure *model.TaskFailure, diagnostics ...*model.TaskFailureDiagnostics) (bool, error) {
	ok, err := r.UpdateTaskTerminalState(id, owner, expected, status, stage, errorText, completedAt, diagnostics...)
	if ok && r.task != nil {
		r.task.Failure = failure
	}
	return ok, err
}

func (r *taskTerminalRepositoryStub) UpdateTaskTerminalState(_ string, _ string, _ model.TaskStatus, status model.TaskStatus, stage string, errorText string, completedAt time.Time, diagnostics ...*model.TaskFailureDiagnostics) (bool, error) {
	r.terminalCalls++
	if r.terminalConflict {
		return false, nil
	}
	if r.terminalError != nil {
		return false, r.terminalError
	}
	if r.task != nil {
		if len(diagnostics) > 0 {
			r.task.FailureDiagnostics = diagnostics[0]
		}
		r.task.Status, r.task.Stage, r.task.Error, r.task.CompletedAt = status, stage, errorText, &completedAt
	}
	return true, nil
}

type taskTerminalReplayStub struct{ statuses []model.TaskStatus }

func (r *taskTerminalReplayStub) finalizeTaskTextReplay(_ string, status model.TaskStatus) error {
	r.statuses = append(r.statuses, status)
	return nil
}

type taskTerminalLoggerStub struct{ messages []string }

func (l *taskTerminalLoggerStub) log(_ string, _ string, _ string, message string, _ string) error {
	l.messages = append(l.messages, message)
	return nil
}

type taskTerminalOutputStub struct {
	deliverCalls int
	calls        int
	order        []string
	deliverErr   error
	err          error
}

func (o *taskTerminalOutputStub) DeliverSucceededTask(model.Task) error {
	o.deliverCalls++
	o.order = append(o.order, "deliver")
	return o.deliverErr
}

func (o *taskTerminalOutputStub) RegisterTaskOutputFromTask(model.Task) error {
	o.calls++
	o.order = append(o.order, "register")
	return o.err
}

func newTaskTerminalCoordinatorForTest(repo taskTerminalRepository, replay *taskTerminalReplayStub, logger *taskTerminalLoggerStub, outputs *taskTerminalOutputStub) *taskTerminalCoordinator {
	return &taskTerminalCoordinator{repo: repo, replay: replay, logger: logger, outputs: outputs, userFacingMessage: func(err error) string { return "public: " + err.Error() }}
}

func TestTaskTerminalConflictDoesNotFinalize(t *testing.T) {
	repo := &taskTerminalRepositoryStub{terminalConflict: true}
	replay := &taskTerminalReplayStub{}
	c := newTaskTerminalCoordinatorForTest(repo, replay, &taskTerminalLoggerStub{}, &taskTerminalOutputStub{})
	err := c.handleExecutionFailure(&model.Task{ID: "task", LeaseOwner: "stale", Status: model.TaskStatusRunning}, errors.New("upstream failed"), false, false)
	if !errors.Is(err, repository.ErrTaskStateConflict) {
		t.Fatalf("missing conflict: %v", err)
	}
	if len(replay.statuses) != 0 {
		t.Fatal("stale worker performed terminal side effects")
	}
}

func TestTaskTerminalPreservesImageAndVideoSubmissionUncertainty(t *testing.T) {
	for name, cause := range map[string]error{
		"image": imageRecoveryError{errors.New("receipt lost")},
		"video": providerSubmissionUnknownError{Cause: errors.New("receipt lost")},
	} {
		t.Run(name, func(t *testing.T) {
			task := &model.Task{ID: "task", Status: model.TaskStatusRunning}
			repo := &taskTerminalRepositoryStub{task: task}
			coordinator := newTaskTerminalCoordinatorForTest(repo, &taskTerminalReplayStub{}, &taskTerminalLoggerStub{}, &taskTerminalOutputStub{})
			if err := coordinator.handleExecutionFailure(task, cause, false, false); !errors.Is(err, cause) {
				t.Fatalf("original failure lost: %v", err)
			}
			if task.Stage != "submission_unknown" || !persistedFailureBlocksRetry(persistableTaskFailureMessage(cause), task.Stage) {
				t.Fatalf("ambiguous paid request became retryable: %+v", task)
			}
			if !classifyTaskFailure(cause).Uncertain {
				t.Fatal("submission uncertainty was lost")
			}
		})
	}
}

func TestTaskTerminalCoordinatorHandlesCancellation(t *testing.T) {
	task := &model.Task{ID: "task-1", UserID: "user-1"}
	repo := &taskTerminalRepositoryStub{task: task}
	replay, logger := &taskTerminalReplayStub{}, &taskTerminalLoggerStub{}
	coordinator := newTaskTerminalCoordinatorForTest(repo, replay, logger, &taskTerminalOutputStub{})
	if err := coordinator.handleExecutionFailure(task, context.Canceled, false, false); err != nil {
		t.Fatalf("handleExecutionFailure() error = %v", err)
	}
	if task.Status != model.TaskStatusCancelled || task.Error != "任务已取消" {
		t.Fatalf("unexpected cancelled task state: status=%s error=%q", task.Status, task.Error)
	}
	if len(replay.statuses) != 1 || replay.statuses[0] != model.TaskStatusCancelled || len(logger.messages) != 1 || repo.terminalCalls != 1 {
		t.Fatalf("expected cancellation side effects, replay=%v logs=%v terminalCalls=%d", replay.statuses, logger.messages, repo.terminalCalls)
	}
}

func TestTaskTerminalCoordinatorRecordsProviderFailure(t *testing.T) {
	task := &model.Task{ID: "task-1", UserID: "user-1"}
	repo := &taskTerminalRepositoryStub{task: task}
	replay := &taskTerminalReplayStub{}
	coordinator := newTaskTerminalCoordinatorForTest(repo, replay, &taskTerminalLoggerStub{}, &taskTerminalOutputStub{})
	failure := errors.New("provider unavailable")
	if err := coordinator.handleExecutionFailure(task, failure, false, true); !errors.Is(err, failure) {
		t.Fatalf("handleExecutionFailure() error = %v, want %v", err, failure)
	}
	if task.Status != model.TaskStatusFailed || task.Error != "public: provider unavailable" {
		t.Fatalf("unexpected failed task state: status=%s error=%q", task.Status, task.Error)
	}
	if len(replay.statuses) != 1 || replay.statuses[0] != model.TaskStatusFailed {
		t.Fatalf("unexpected replay statuses: %v", replay.statuses)
	}
}

func TestTaskTerminalCoordinatorLogsUnrecordedProviderFailure(t *testing.T) {
	task := &model.Task{ID: "task-1", UserID: "user-1"}
	coordinator := newTaskTerminalCoordinatorForTest(&taskTerminalRepositoryStub{task: task}, &taskTerminalReplayStub{}, &taskTerminalLoggerStub{}, &taskTerminalOutputStub{})
	var loggedTask model.Task
	var loggedErr error
	coordinator.logFailedAttempt = func(value model.Task, err error) { loggedTask, loggedErr = value, err }
	failure := errors.New("provider preflight failed")
	if err := coordinator.handleExecutionFailure(task, failure, false, true); !errors.Is(err, failure) {
		t.Fatalf("handleExecutionFailure() error = %v, want %v", err, failure)
	}
	if loggedTask.ID != task.ID || !errors.Is(loggedErr, failure) {
		t.Fatalf("logged failure = task:%#v error:%v", loggedTask, loggedErr)
	}
}

func TestTaskTerminalCoordinatorReturnsTerminalStateWriteError(t *testing.T) {
	task := &model.Task{ID: "task-1", UserID: "user-1"}
	terminalError := errors.New("database unavailable")
	coordinator := newTaskTerminalCoordinatorForTest(&taskTerminalRepositoryStub{task: task, terminalError: terminalError}, &taskTerminalReplayStub{}, &taskTerminalLoggerStub{}, &taskTerminalOutputStub{})
	providerError := errors.New("provider unavailable")
	if err := coordinator.handleExecutionFailure(task, providerError, false, true); !errors.Is(err, providerError) || !errors.Is(err, terminalError) {
		t.Fatalf("handleExecutionFailure() error = %v, want provider and terminal errors", err)
	}
}

func TestTaskTerminalCoordinatorReturnsOutputRegistrationErrorAfterSuccess(t *testing.T) {
	task := &model.Task{ID: "task-1", UserID: "user-1"}
	outputError := errors.New("project output unavailable")
	outputs := &taskTerminalOutputStub{err: outputError}
	coordinator := newTaskTerminalCoordinatorForTest(&taskTerminalRepositoryStub{task: task}, &taskTerminalReplayStub{}, &taskTerminalLoggerStub{}, outputs)
	if err := coordinator.handleSuccess(task); !errors.Is(err, outputError) {
		t.Fatalf("handleSuccess() error = %v, want %v", err, outputError)
	}
	if outputs.deliverCalls != 2 || outputs.calls != 1 {
		t.Fatalf("expected delivery, registration, then delivery bind, deliver=%d register=%d", outputs.deliverCalls, outputs.calls)
	}
	if got := strings.Join(outputs.order, ","); got != "deliver,register,deliver" {
		t.Fatalf("output order = %s", got)
	}
}

func TestTaskTerminalCoordinatorDeliversBeforeWorkflowRegistration(t *testing.T) {
	task := &model.Task{ID: "task-1", UserID: "user-1"}
	deliverError := errors.New("delivery unavailable")
	outputs := &taskTerminalOutputStub{deliverErr: deliverError}
	coordinator := newTaskTerminalCoordinatorForTest(&taskTerminalRepositoryStub{task: task}, &taskTerminalReplayStub{}, &taskTerminalLoggerStub{}, outputs)
	if err := coordinator.handleSuccess(task); !errors.Is(err, deliverError) {
		t.Fatalf("handleSuccess() error = %v, want %v", err, deliverError)
	}
	if outputs.deliverCalls != 2 || outputs.calls != 1 {
		t.Fatalf("delivery failure still registers workflow output, deliver=%d register=%d", outputs.deliverCalls, outputs.calls)
	}
	if got := strings.Join(outputs.order, ","); got != "deliver,register,deliver" {
		t.Fatalf("output order = %s", got)
	}
}

func TestTaskTerminalCoordinatorReturnsTaskReadErrorAfterSuccess(t *testing.T) {
	task := &model.Task{ID: "task-1", UserID: "user-1"}
	taskError := errors.New("task database unavailable")
	coordinator := newTaskTerminalCoordinatorForTest(&taskTerminalRepositoryStub{taskError: taskError}, &taskTerminalReplayStub{}, &taskTerminalLoggerStub{}, &taskTerminalOutputStub{})
	if err := coordinator.handleSuccess(task); !errors.Is(err, taskError) {
		t.Fatalf("handleSuccess() error = %v, want %v", err, taskError)
	}
}

// 终态写入时只归类一次：结构化失败记录分类、依据和上游原话，读取时不再从文本反推。
func TestStructuredTaskFailureIsClassifiedOnceAndReadBack(t *testing.T) {
	err := providerHTTPError{StatusCode: 400, Body: `{"error":{"code":"GPT_IMAGE_UPSTREAM_ERROR","message":"非常抱歉，生成的图片可能违反了我们的内容政策。"}}`}
	stored := structuredTaskFailure("任务失败", err)
	if stored == nil || stored.Category != "moderation_output" || stored.Basis != "keyword" || stored.ProviderMessage == "" || stored.Reason != "" {
		t.Fatalf("unexpected structured failure: %+v", stored)
	}
	// 落库的结构化结果优先于（可能已过时的）Error 文本。
	task := model.Task{Status: model.TaskStatusFailed, Stage: "任务失败", Error: "模型不接受当前参数。请检查模型、尺寸、时长、格式或数量后重试。", Failure: stored}
	summary := taskSummaryForOutput(task)
	if summary.ErrorCode != "moderation_output" || summary.Failure == nil || strings.Contains(summary.Error, "尺寸") {
		t.Fatalf("summary still derived from text: code=%q error=%q", summary.ErrorCode, summary.Error)
	}
	// 提交结果未确认优先：上游原话不能把它变成可重试。
	uncertain := structuredTaskFailure("submission_unknown", err)
	if uncertain.Category != "submission_uncertain" || !uncertain.Uncertain || uncertain.Retryable {
		t.Fatalf("submission_unknown lost its guard: %+v", uncertain)
	}
	// 旧任务没有结构化结果时，仍按原有方式从文本归类。
	legacy := taskSummaryForOutput(model.Task{Status: model.TaskStatusFailed, Error: "请求过于频繁。请稍后再试。"})
	if legacy.ErrorCode != "throttled" || legacy.Failure != nil {
		t.Fatalf("legacy fallback changed: %+v", legacy)
	}
}
