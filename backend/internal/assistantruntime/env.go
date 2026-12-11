package assistantruntime

import (
	"os"
	"strconv"
	"strings"

	"infinite-canvas/backend/internal/assistant"
)

type childPin struct {
	Port       int
	Nonce      string
	ListenFD   string
	Lifetime   bool
	OpsURL     string
	DesktopTok string
}

func (h *Host) buildEnv(provider assistant.Provider, pin childPin) []string {
	env := filterInheritedEnv(h.environ())
	set := func(key, value string) {
		env = setEnvValue(env, key, value)
	}
	set("VETRA_AGENT_DATA_DIR", h.dataDir())
	set("VETRA_AGENT_MODEL", provider.Model)
	set("VETRA_AGENT_TOOL_PARAMETER_MODE", provider.EffectiveToolParameterMode())
	// 只在配置了才写：0 表示沿用宿主默认，不能把开发者手动设置的值覆盖成空。
	if provider.ContextWindow > 0 {
		set("VETRA_AGENT_CONTEXT_WINDOW", strconv.Itoa(provider.ContextWindow))
	}
	if provider.MaxOutputTokens > 0 {
		set("VETRA_AGENT_MAX_TOKENS", strconv.Itoa(provider.MaxOutputTokens))
	}
	set("VETRA_AGENT_CHANNEL_ID", provider.ChannelID)
	set("VETRA_AGENT_BASE_URL", hostBaseURL(provider.BaseURL, provider.Protocol))
	set("VETRA_AGENT_API", hostAPI(provider.Protocol))
	set("VETRA_OPS_URL", pin.OpsURL)
	set("VETRA_AGENT_HOST_TOKEN", h.hostToken())
	set("VETRA_AGENT_DESKTOP_TOKEN", pin.DesktopTok)
	set("VETRA_AGENT_API_KEY", provider.APIKey)
	if pin.Port > 0 {
		set("VETRA_AGENT_PORT", strconv.Itoa(pin.Port))
	} else {
		set("VETRA_AGENT_PORT", "")
	}
	set("VETRA_AGENT_INSTANCE_NONCE", pin.Nonce)
	set("VETRA_AGENT_LISTEN_FD", pin.ListenFD)
	if pin.Lifetime {
		set("VETRA_AGENT_LIFETIME_STDIN", "1")
	} else {
		set("VETRA_AGENT_LIFETIME_STDIN", "")
	}
	set("VETRA_OWNER_TOKEN", "")
	set("VETRA_AGENT_HOST_URL", "")
	return env
}

func filterInheritedEnv(inherited []string) []string {
	out := make([]string, 0, len(inherited))
	for _, entry := range inherited {
		key, _, found := strings.Cut(entry, "=")
		if !found {
			continue
		}
		if stripInheritedKey(key) {
			continue
		}
		out = append(out, entry)
	}
	return out
}

func stripInheritedKey(key string) bool {
	upper := strings.ToUpper(strings.TrimSpace(key))
	switch upper {
	case "VETRA_OWNER_TOKEN", "VETRA_OPS_URL", "VETRA_AGENT_HOST_URL":
		return true
	case "OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_API_BASE", "OPENAI_ORG_ID", "OPENAI_ORGANIZATION":
		return true
	case "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN":
		return true
	case "GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY":
		return true
	case "AZURE_OPENAI_API_KEY", "AZURE_OPENAI_ENDPOINT":
		return true
	case "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN":
		return true
	case "XAI_API_KEY", "GROQ_API_KEY", "MISTRAL_API_KEY", "TOGETHER_API_KEY",
		"FIREWORKS_API_KEY", "DEEPSEEK_API_KEY", "COHERE_API_KEY", "PERPLEXITY_API_KEY",
		"CLAUDE_API_KEY", "NPM_TOKEN", "NODE_AUTH_TOKEN":
		return true
	}
	if strings.HasPrefix(upper, "VETRA_AGENT_") {
		return !agentTunableKey(upper)
	}
	return false
}

// agentTunableKey is a non-authority child setting (timeouts, budgets, origin).
// Credentials, listen identity, model, and ops URL are never tunables.
func agentTunableKey(upper string) bool {
	switch upper {
	case "VETRA_AGENT_MAX_TOKENS", "VETRA_AGENT_CONTEXT_WINDOW",
		"VETRA_AGENT_TURN_TIMEOUT_MS", "VETRA_AGENT_MAX_REQUESTS_PER_TURN",
		"VETRA_AGENT_MAX_TOOL_STEPS_PER_TURN", "VETRA_AGENT_TOTAL_REQUEST_BUDGET",
		"VETRA_AGENT_ALLOWED_ORIGIN", "VETRA_AGENT_READ_ONLY",
		"VETRA_AGENT_MAX_REQUESTS", "VETRA_AGENT_THINKING":
		return true
	}
	return false
}

func setEnvValue(env []string, key, value string) []string {
	prefix := key + "="
	kept := make([]string, 0, len(env)+1)
	for _, entry := range env {
		if strings.HasPrefix(entry, prefix) {
			continue
		}
		kept = append(kept, entry)
	}
	return append(kept, key+"="+value)
}

func envValue(env []string, key string) string {
	prefix := key + "="
	got := ""
	for _, entry := range env {
		if strings.HasPrefix(entry, prefix) {
			got = strings.TrimPrefix(entry, prefix)
		}
	}
	return got
}

func envHasKey(env []string, key string) bool {
	prefix := key + "="
	for _, entry := range env {
		if strings.HasPrefix(entry, prefix) {
			return true
		}
	}
	return false
}

// hostAPI 把渠道协议映射成 pi-ai 的 API 适配器名；宿主按它构造模型定义。
func hostAPI(protocol string) string {
	switch protocol {
	case "claude-api":
		return "anthropic-messages"
	case "responses":
		return "openai-responses"
	default:
		return "openai-completions"
	}
}

// hostBaseURL 按适配器约定整理接口地址：
// OpenAI 兼容 SDK 会在 baseURL 后直接拼 /chat/completions 或 /responses，所以要带 /v1；
// Anthropic SDK 自己拼 /v1/messages，所以要去掉 /v1。渠道配置里两种写法都可能出现。
func hostBaseURL(baseURL, protocol string) string {
	trimmed := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if trimmed == "" {
		return ""
	}
	hasV1 := strings.HasSuffix(trimmed, "/v1")
	if hostAPI(protocol) == "anthropic-messages" {
		if hasV1 {
			return strings.TrimSuffix(trimmed, "/v1")
		}
		return trimmed
	}
	if hasV1 {
		return trimmed
	}
	return trimmed + "/v1"
}

func (h *Host) environ() []string {
	if h != nil && h.opts.Environ != nil {
		return append([]string{}, h.opts.Environ()...)
	}
	return os.Environ()
}

func (h *Host) hostToken() string {
	if h != nil && h.opts.HostToken != nil {
		return strings.TrimSpace(h.opts.HostToken())
	}
	return ReadHostToken(h.dataDir())
}
