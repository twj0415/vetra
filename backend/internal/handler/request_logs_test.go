package handler

import (
	"testing"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/model"
)

func TestProjectRequestLogHidesPayloadFromList(t *testing.T) {
	item := model.ApiCallLog{ID: "log-1", RequestBody: `{"prompt":"private"}`, ResponseBody: `{"data":[]}`, ProviderErrorMessage: "Upstream request failed", ProviderErrorCode: "upstream_error", ErrorCode: "provider_unavailable", ErrorReason: "模型服务暂时不可用", ErrorAction: "请稍后重试"}

	list := projectRequestLog(item, false)
	if list.RequestBody != "" || list.ResponseBody != "" || list.ProviderErrorMessage != "" {
		t.Fatalf("list payload must be omitted: %#v", list)
	}

	detail := projectRequestLog(item, true)
	if detail.RequestBody != item.RequestBody || detail.ResponseBody != item.ResponseBody || detail.ProviderErrorMessage != item.ProviderErrorMessage || detail.ProviderErrorCode != item.ProviderErrorCode || detail.ErrorReason != item.ErrorReason || detail.ErrorCode != item.ErrorCode {
		t.Fatalf("detail payload missing: %#v", detail)
	}
}

func TestValidRequestLogFilterAcceptsModelTestOrigin(t *testing.T) {
	if !validRequestLogFilter(app.RequestLogFilters{Origin: "test"}) {
		t.Fatal("model test origin should be a supported request log filter")
	}
}
