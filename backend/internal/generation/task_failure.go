package generation

import "infinite-canvas/backend/internal/model"

// TaskFailureVersion 是 tasks.failure JSON 的结构版本。
const TaskFailureVersion = 1

// ToTaskFailure 把一次归类结果转成可落库的结构化失败。字典里能查到的文案
// （分类文案、错误码文案、兜底文案）不落库，展示时按 Category 读字典，
// 这样改字典对历史任务同样生效；只有规则拼出的带数字专属文案才保存。
func (f Failure) ToTaskFailure() *model.TaskFailure {
	f = normalizeFailure(f)
	out := &model.TaskFailure{
		Version:         TaskFailureVersion,
		Category:        f.ErrorCode(),
		PolicyCategory:  policyIfDifferent(f),
		Basis:           f.basis(),
		ProviderCode:    sanitizeProviderCode(f.ProviderCode),
		ProviderMessage: sanitizeProviderText(f.ProviderMessage),
		HTTPStatus:      f.HTTPStatus,
		RequestID:       sanitizeDebugID(f.RequestID),
		Uncertain:       f.Uncertain,
		Retryable:       f.Retryable,
	}
	if !f.copyFromCatalog() {
		out.Reason, out.Action = f.Reason, f.Action
	}
	return out
}

// basis 记录判断依据，供展示层区分“确定的分类”和“只凭状态码的兜底”。
func (f Failure) basis() string {
	switch {
	case f.Category == CategoryUnknown:
		return "none"
	case f.confirmedPreparation():
		// 本地准备失败带着同名代码，但证据来自本地类型化错误，不是上游。
		return "local"
	case f.FromCode && f.ProviderCode == "":
		return "local"
	case f.FromCode:
		return "code"
	case f.Reason == errorCatalog.Fallback.Reason:
		return "status"
	case f.BasedOnKeyword():
		return "keyword"
	case f.ProviderMessage != "" || f.Structured:
		return "rule"
	default:
		return "status"
	}
}

func (f Failure) copyFromCatalog() bool {
	if f.Reason == "" {
		return true
	}
	if f.Reason == errorCatalog.Fallback.Reason && f.Action == errorCatalog.Fallback.Action {
		return true
	}
	if entry, ok := errorCatalog.Categories[f.Category]; ok && entry.Reason == f.Reason && entry.Action == f.Action {
		return true
	}
	if copyText, ok := codeCopy(f.ProviderCode, f.Category); ok && copyText.Reason == f.Reason && copyText.Action == f.Action {
		return true
	}
	return false
}

// FailureFromTask 把落库的结构化失败还原成 Failure，展示文案按字典补齐。
// 旧任务没有结构化失败时返回 false，由调用方回退到 Error 文本。
func FailureFromTask(stored *model.TaskFailure) (Failure, bool) {
	if stored == nil || stored.Category == "" {
		return Failure{}, false
	}
	category := FailureCategory(stored.Category)
	if _, ok := errorCatalog.Categories[category]; !ok {
		category = CategoryUnknown
	}
	failure := Failure{
		Category:        category,
		ProviderCode:    stored.ProviderCode,
		ProviderMessage: stored.ProviderMessage,
		HTTPStatus:      stored.HTTPStatus,
		RequestID:       stored.RequestID,
		Uncertain:       stored.Uncertain,
		FromCode:        stored.Basis == "code" || stored.Basis == "local",
		Structured:      true,
		Reason:          stored.Reason,
		Action:          stored.Action,
	}
	if policy := FailureCategory(stored.PolicyCategory); policy != "" {
		if _, ok := errorCatalog.Categories[policy]; ok {
			failure.PolicyCategory = policy
		}
	}
	if failure.Reason == "" && stored.Basis == "status" && category == CategoryInvalidParams {
		rejectionFallback(&failure)
	}
	return normalizeFailure(failure), true
}

// confirmedPreparation 与 BlocksManualRetry 使用同一判据：只有完整的本地准备失败文案
// 才证明请求未发出，上游响应带同名代码不算。
func (f Failure) confirmedPreparation() bool {
	copy, ok := referencePreparationCopies[f.ProviderCode]
	return ok && !f.Uncertain && f.Category == CategoryProviderUnavailable && f.Reason == copy.reason && f.Action == copy.action
}

func policyIfDifferent(f Failure) string {
	if f.BasedOnKeyword() {
		return string(f.PolicyCategory)
	}
	return ""
}
