package app

import (
	"errors"
	"testing"

	"infinite-canvas/backend/internal/outbound"
)

func TestGenerationDeliveryObservationRecordsFirstDataWithoutProgressEvent(t *testing.T) {
	observation := &generationDeliveryObservation{}
	observation.recordProgress(outbound.ResumableProgress{
		Attempt:         1,
		DownloadedBytes: 0,
		State:           "downloading",
	})
	if !observation.firstDataAt.IsZero() {
		t.Fatal("first data should not be recorded for the attempt-start event")
	}

	observation.recordFirstData(128)
	if observation.firstDataAt.IsZero() {
		t.Fatal("first data timestamp was not recorded")
	}
	if observation.bytes != 128 {
		t.Fatalf("bytes = %d, want 128", observation.bytes)
	}
	firstDataAt := observation.firstDataAt
	observation.recordFirstData(256)
	if !observation.firstDataAt.Equal(firstDataAt) {
		t.Fatal("first data timestamp changed after the first chunk")
	}
	if observation.bytes != 256 {
		t.Fatalf("bytes = %d, want 256", observation.bytes)
	}
}

func TestGenerationDeliveryErrorCodeUsesStageAndTypedErrors(t *testing.T) {
	if got := generationDeliveryErrorCodeAtStage(errors.New("上游返回了中文错误"), "download"); got != "download_failed" {
		t.Fatalf("download error code = %q, want download_failed", got)
	}
	if got := generationDeliveryErrorCodeAtStage(errors.New("上游返回了中文错误"), "decode"); got != "decode_failed" {
		t.Fatalf("decode error code = %q, want decode_failed", got)
	}
	if got := generationDeliveryErrorCodeAtStage(&outbound.HTTPStatusError{StatusCode: 429, Status: "429 Too Many Requests"}, "download"); got != "upstream_http_429" {
		t.Fatalf("upstream error code = %q, want upstream_http_429", got)
	}
}

func TestGenerationDeliveryLogIdentitySanitizesTaskID(t *testing.T) {
	taskID, outputIndex := generationDeliveryIdentityForLog("task/with?secret=1:3")
	if taskID != "task_with_secret_1" || outputIndex != 3 {
		t.Fatalf("identity = %q/%d, want task_with_secret_1/3", taskID, outputIndex)
	}
}
