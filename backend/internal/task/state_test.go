package task

import (
	"testing"

	"infinite-canvas/backend/internal/model"
)

func TestProjectLifecycleStateUsesDurableTaskFacts(t *testing.T) {
	tests := []struct {
		name               string
		status             model.TaskStatus
		stage              string
		resultState        string
		outputs            []CanonicalOutput
		failedRetryBlocked bool
		want               LifecycleState
	}{
		{name: "preparing", status: model.TaskStatusRunning, stage: "准备中", want: LifecyclePreparing},
		{name: "awaiting confirmation", status: model.TaskStatusFailed, stage: "submission_unknown", want: LifecycleAwaitingConfirmation},
		{name: "submitting", status: model.TaskStatusRunning, stage: "正在连接上游", want: LifecycleSubmitting},
		{name: "queued", status: model.TaskStatusQueued, stage: "等待队列调度", want: LifecycleQueued},
		{name: "upstream processing", status: model.TaskStatusRunning, stage: "generating", want: LifecycleUpstreamProcessing},
		{name: "result downloading", status: model.TaskStatusRunning, stage: "正在取回生成结果", want: LifecycleResultDownloading},
		{name: "materializing", status: model.TaskStatusSucceeded, resultState: ResultStateMaterializing, want: LifecycleMaterializing},
		{name: "partial completed", status: model.TaskStatusSucceeded, outputs: []CanonicalOutput{
			{OutputIndex: 0, MaterializedAssetID: "asset-1"},
			{OutputIndex: 1, MaterializationErrorCode: MaterializeErrorResourceNotReady},
		}, want: LifecyclePartialCompleted},
		{name: "partial completed after terminal sibling failure", status: model.TaskStatusSucceeded, resultState: ResultStateFailedPermanent, outputs: []CanonicalOutput{
			{OutputIndex: 0, MaterializedAssetID: "asset-1"},
			{OutputIndex: 1, MaterializationErrorCode: MaterializeErrorUnsupportedShape},
		}, failedRetryBlocked: true, want: LifecyclePartialCompleted},
		{name: "completed", status: model.TaskStatusSucceeded, resultState: ResultStateReady, want: LifecycleCompleted},
		{name: "cancelled", status: model.TaskStatusCancelled, stage: "cancelled", want: LifecycleCancelled},
		{name: "retryable failure", status: model.TaskStatusFailed, want: LifecycleRetryableFailure},
		{name: "permanent failure", status: model.TaskStatusFailed, failedRetryBlocked: true, want: LifecyclePermanentFailure},
		{name: "unknown status", status: model.TaskStatus("unexpected"), want: LifecycleStatusUnavailable},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := ProjectLifecycleState(tt.status, tt.stage, tt.resultState, tt.outputs, tt.failedRetryBlocked)
			if got != tt.want {
				t.Fatalf("ProjectLifecycleState() = %q, want %q", got, tt.want)
			}
		})
	}
}
