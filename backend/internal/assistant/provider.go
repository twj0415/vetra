// Package assistant holds the canonical assistant-provider value, reason, and
// fingerprint contracts. Selection stays in app; process lifecycle stays in
// assistantruntime. Neither domain imports the other.
package assistant

import (
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"strings"
)

// 助手不可用的机器可读原因；UI 按 reason 映射文案，不解析 msg。
const (
	ReasonModelNotConfigured       = "model_not_configured"
	ReasonCredentialMissing        = "credential_missing"
	ReasonProtocolUnsupported      = "model_protocol_unsupported"
	ReasonToolParameterModeInvalid = "model_tool_parameter_mode_invalid"
	ReasonModelLimitsInvalid       = "model_limits_invalid"
	ToolParameterModeStrict        = "strict"
	ToolParameterModeCompatible    = "compatible"
)

// 模型上下文窗口与单次输出上限的合法范围。0 按 EffectiveModelLimits 补全默认值。
// 下限排除明显的误填（把"千"当成"个"）；上限覆盖目前公开的最大窗口并留有余量。
const (
	DefaultContextWindow   = 128000
	DefaultMaxOutputTokens = 16384
	MinContextWindow       = 4096
	MaxContextWindow       = 10_000_000
	MinOutputTokens        = 256
	MaxOutputTokensCap     = 1_000_000
)

// EffectiveModelLimits fills omitted limits, keeping room for input on small windows.
func EffectiveModelLimits(window, output int) (int, int) {
	if window == 0 {
		window = DefaultContextWindow
	}
	if output == 0 {
		output = min(DefaultMaxOutputTokens, window/4)
	}
	return window, output
}

// ValidModelLimits 判断一组模型限制能否交给宿主。
// 输出上限必须小于窗口：宿主在每次请求前要求"已有输入 + 输出预留 < 窗口"，
// 预留不小于窗口时，任何请求都会被拒绝。
func ValidModelLimits(contextWindow, maxOutputTokens int) bool {
	if contextWindow != 0 && (contextWindow < MinContextWindow || contextWindow > MaxContextWindow) {
		return false
	}
	if maxOutputTokens != 0 && (maxOutputTokens < MinOutputTokens || maxOutputTokens > MaxOutputTokensCap) {
		return false
	}
	window, output := EffectiveModelLimits(contextWindow, maxOutputTokens)
	return output < window
}

// UnavailableError 承载稳定 reason，让 handler 直接投影成契约里的状态。
type UnavailableError struct {
	Reason  string
	Message string
}

func (e *UnavailableError) Error() string {
	if e == nil {
		return ""
	}
	if strings.TrimSpace(e.Message) != "" {
		return e.Message
	}
	return e.Reason
}

// Provider 是助手宿主要用的一次性连接信息（含密钥，只在进程内传递）。
type Provider struct {
	ChannelID   string
	ChannelName string
	// Model 是渠道内的模型 id（不含 channel:: 前缀）；ModelKey 是配置里的原值。
	Model             string
	ModelKey          string
	Protocol          string
	BaseURL           string
	APIKey            string
	ToolParameterMode string
	// ContextWindow 与 MaxOutputTokens 来自文本模型能力配置；0 表示未配置。
	ContextWindow   int
	MaxOutputTokens int
}

func (p Provider) EffectiveToolParameterMode() string {
	if p.ToolParameterMode == "" {
		return ToolParameterModeStrict
	}
	return p.ToolParameterMode
}

// Fingerprint 是「当前生效的供应商配置」的稳定指纹：变化即说明宿主环境已过期。
// 密钥只进哈希，不进任何可读输出。
func (p Provider) Fingerprint() string {
	sum := sha256.Sum256([]byte(p.APIKey))
	digest := sha256.Sum256([]byte(strings.Join([]string{
		p.ChannelID, p.Model, p.BaseURL, p.Protocol, hex.EncodeToString(sum[:]), p.EffectiveToolParameterMode(),
		strconv.Itoa(p.ContextWindow), strconv.Itoa(p.MaxOutputTokens),
	}, "\x00")))
	return hex.EncodeToString(digest[:])
}
