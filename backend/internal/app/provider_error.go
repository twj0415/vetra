package app

import (
	"errors"
	"strings"

	"infinite-canvas/backend/internal/generation"
)

const contentModerationErrorCode = "sensitive_words_detected"

const contentModerationRetryMessage = "内容未通过安全审核，请修改提示词或参考图后重新生成；原任务不能直接重试"
const submissionUncertainRetryMessage = "提交结果尚未确认，请先查询原任务，不要立即重新提交"
const downloadFailureRetryMessage = "生成结果下载失败，请先重新加载或查询原任务，不要立即重新提交"

// 业务失败识别统一由 generation 包实现，避免两份规则分叉。
func providerFailureDetails(payload map[string]any) (string, string) {
	return generation.FailureDetails(payload)
}

func providerResponseBusinessFailure(responseBody []byte) (string, string, bool) {
	return generation.ResponseBusinessFailure(responseBody)
}

func providerPayloadBusinessFailure(payload map[string]any) (string, string, bool) {
	return generation.PayloadBusinessFailure(payload)
}

func isContentModerationFailure(value string) bool {
	if strings.Contains(strings.ToLower(value), contentModerationErrorCode) {
		return true
	}
	return classifyTaskFailure(errors.New(value)).IsModeration()
}
