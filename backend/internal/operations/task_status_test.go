package operations_test

import (
	"encoding/json"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
)

func TestTaskGetPreservesSubmissionUncertainty(t *testing.T) {
	h := newHarness(t)
	sqlDB, err := h.service.Database().DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	task := model.Task{ID: "uncertain-image", UserID: h.userID, Type: "canvas_image", Status: model.TaskStatusFailed, Stage: "submission_unknown", Attempts: 1, InputJSON: "{}", Error: "HTTP 502 https://private.example?token=secret", FailureDiagnostics: &model.TaskFailureDiagnostics{Source: "upstream_http", HTTPStatus: 502, Summary: "private upstream response"}}
	if err := h.service.Database().Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	result, err := h.execute(t, operations.ManualCaller(false), "task.get", "", map[string]any{"taskId": task.ID})
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(result.Result)
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Status                string `json:"status"`
		SubmissionUncertain   bool   `json:"submissionUncertain"`
		RetryBlocked          bool   `json:"retryBlocked"`
		ProviderTaskAvailable bool   `json:"providerTaskAvailable"`
		Failure               struct {
			Category   string `json:"category"`
			Message    string `json:"message"`
			HTTPStatus int    `json:"httpStatus"`
		} `json:"failure"`
	}
	if err := json.Unmarshal(encoded, &got); err != nil {
		t.Fatal(err)
	}
	if got.Status != "failed" || !got.SubmissionUncertain || !got.RetryBlocked || got.ProviderTaskAvailable || got.Failure.Category != "submission_uncertain" || got.Failure.HTTPStatus != 502 {
		t.Fatalf("missing uncertainty: %s", encoded)
	}
	if got.Failure.Message == "" || strings.Contains(string(encoded), "private") || strings.Contains(string(encoded), "secret") {
		t.Fatalf("unsafe or missing explanation: %s", encoded)
	}
	var stored model.Task
	if err := h.service.Database().First(&stored, "id = ?", task.ID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.Attempts != 1 || stored.Status != model.TaskStatusFailed {
		t.Fatal("reading status changed the original task")
	}
}
