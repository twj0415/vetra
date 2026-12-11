package app

import (
	"context"
	"errors"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/model"
)

func TestEnrichAPICallLogRecordsStablePaymentRequiredCode(t *testing.T) {
	log := &model.ApiCallLog{Status: model.ApiCallStatusFailed, StatusCode: 402}
	(&Service{}).EnrichAPICallLog(log, []byte(`{"error":{"message":"insufficient balance api-key=secret"}}`))
	if log.ErrorCode != "quota_unknown" {
		t.Fatalf("ErrorCode = %q, want quota_unknown", log.ErrorCode)
	}
	if log.Error == "" || log.Error == "insufficient balance api-key=secret" || strings.Contains(log.Error, "secret") || strings.Contains(log.Error, "api-key") {
		t.Fatalf("unsafe or empty user-facing error: %q", log.Error)
	}
}

func TestCallLogKeepsSpecificFailureWithoutRawProviderEcho(t *testing.T) {
	for _, status := range []int{200, 400, 402, 451} {
		log := &model.ApiCallLog{Status: model.ApiCallStatusFailed, StatusCode: status}
		(&Service{}).EnrichAPICallLog(log, []byte(`{"error":{"code":"prompt_blocked","message":"content safety policy prompt=PRIVATE api_key=PRIVATE"}}`))
		if log.ErrorCode != "moderation_input" || log.ProviderErrorCode != "prompt_blocked" || !strings.Contains(log.Error, "内容安全审核") || strings.Contains(log.Error+log.ProviderErrorMessage, "PRIVATE") {
			t.Fatalf("status %d: unsafe or generic diagnostics: %s %s", status, log.ErrorCode, log.Error)
		}
	}
}

func TestRequestLogFailureDetails(t *testing.T) {
	for _, tc := range []struct {
		name                           string
		status                         int
		body, category, reason, detail string
	}{
		{"gateway", 502, `{"error":{"message":"Upstream request failed"}}`, "provider_unavailable", "模型服务暂时不可用", "Upstream request failed"},
		{"gateway generic code", 502, `{"error":{"code":"upstream_error","message":"Upstream request failed"}}`, "provider_unavailable", "模型服务暂时不可用", "Upstream request failed"},
		{"ambiguous rejection", 400, `{"error":{"message":"您的请求无法用于生成图像。该请求可能因安全政策被拦截，或不适合进行图像生成。"}}`, "invalid_params", "模型服务拒绝了本次请求", "您的请求无法用于生成图像"},
		{"specific parameter", 400, `{"error":{"code":"invalid_parameter","message":"size must be 1024x1024"}}`, "invalid_params", "模型不接受当前参数", "size must be 1024x1024"},
		{"business failure", 200, `{"error":{"code":"content_policy_violation","message":"blocked by content safety policy"}}`, "moderation_input", "内容安全审核", "blocked by content safety policy"},
		{"plain body", 503, "Upstream request failed", "provider_unavailable", "模型服务暂时不可用", "Upstream request failed"},
		{"string error", 502, `{"error":"Upstream request failed"}`, "provider_unavailable", "模型服务暂时不可用", "Upstream request failed"},
		{"stream error", 200, "data: {\"error\":{\"code\":\"content_policy_violation\",\"message\":\"blocked by content safety policy\"}}\n\n", "moderation_input", "内容安全审核", "blocked by content safety policy"},
		{"stream non-error message after failure", 200, "data: {\"error\":{\"code\":\"content_policy_violation\",\"message\":\"blocked by content safety policy\"}}\n\ndata: {\"type\":\"message_start\",\"message\":{\"id\":\"message_12345\",\"content\":[]}}\n\n", "moderation_input", "内容安全审核", "blocked by content safety policy"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			item := &model.ApiCallLog{Status: model.ApiCallStatusFailed, StatusCode: tc.status}
			(&Service{}).EnrichAPICallLog(item, []byte(tc.body))
			if item.ErrorCode != tc.category || !strings.Contains(item.ErrorReason, tc.reason) || !strings.Contains(item.ProviderErrorMessage, tc.detail) || item.ErrorAction == "" {
				t.Fatalf("incorrect details: %+v", item)
			}
		})
	}
}

func TestRequestLogRetainsTypedTransportFailure(t *testing.T) {
	for _, tc := range []struct {
		err      error
		category string
	}{
		{context.Canceled, "cancelled"}, {context.DeadlineExceeded, "timeout"}, {errors.New("dial tcp: connection refused"), "network"},
	} {
		for _, status := range []int{0, 200} {
			item := &model.ApiCallLog{Status: model.ApiCallStatusFailed, StatusCode: status}
			applyAPICallFailure(item, generation.ClassifyError(tc.err))
			before := item.Error
			(&Service{}).EnrichAPICallLog(item, []byte("partial response"))
			if item.ErrorCode != tc.category || item.Error != before || item.ProviderErrorMessage != "" {
				t.Fatalf("transport failure lost: %+v", item)
			}
		}
	}
}

func TestRequestLogUpstreamDetailsAreSanitized(t *testing.T) {
	for _, body := range []string{
		`{"error":{"message":"failed api_key=PRIVATE https://host/file?token=PRIVATE prompt=PRIVATE"}}`,
		`{"error":{"message":"Authorization: Bearer PRIVATE"}}`,
		`<html><body>PRIVATE</body></html>`,
		`{"headers":{"api_key":"PRIVATE"}}`,
	} {
		item := &model.ApiCallLog{Status: model.ApiCallStatusFailed, StatusCode: 502}
		(&Service{}).EnrichAPICallLog(item, []byte(body))
		if strings.Contains(item.Error+item.ProviderErrorMessage, "PRIVATE") {
			t.Fatalf("secret leaked: %+v", item)
		}
	}
}

func TestRequestLogHostReadTimeoutIsNotAnUpstreamError(t *testing.T) {
	item := &model.ApiCallLog{Status: model.ApiCallStatusFailed, StatusCode: 200}
	(&Service{}).EnrichAPICallLog(item, []byte(`{"error":{"type":"transport_error","code":"upstream_timeout","message":"等待模型响应超时"}}`))
	if item.ErrorCode != "timeout" || item.ProviderErrorCode != "" || item.ProviderErrorMessage != "" {
		t.Fatalf("host failure mislabeled: %+v", item)
	}
}

// 同一条上游报错，请求日志与任务记录给出相同的分类、原因和建议。
func TestRequestLogAndTaskShareFailureClassification(t *testing.T) {
	for _, tc := range []struct {
		status int
		body   string
	}{
		{400, `{"error":{"code":"GPT_IMAGE_UPSTREAM_ERROR","message":"非常抱歉，生成的图片可能违反了我们的内容政策。"}}`},
		{400, `{"error":{"message":"trace only"}}`},
		{503, `{"error":{"code":"video_queue_full","message":"video queue is full, please retry later"}}`},
	} {
		item := &model.ApiCallLog{Status: model.ApiCallStatusFailed, StatusCode: tc.status}
		(&Service{}).EnrichAPICallLog(item, []byte(tc.body))
		stored := structuredTaskFailure("任务失败", providerHTTPError{StatusCode: tc.status, Body: tc.body})
		summary := taskSummaryForOutput(model.Task{Status: model.TaskStatusFailed, Error: "x", Failure: stored})
		if item.ErrorCode != stored.Category || item.ErrorCode != summary.ErrorCode || item.Error != summary.Error {
			t.Fatalf("log and task disagree for %s: log=%q/%q task=%q/%q", tc.body, item.ErrorCode, item.Error, summary.ErrorCode, summary.Error)
		}
	}
}
