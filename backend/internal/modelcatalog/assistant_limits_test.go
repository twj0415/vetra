package modelcatalog

import (
	"strings"
	"testing"

	"infinite-canvas/backend/internal/assistant"
)

func limitsSnapshot(window, output int) AssistantConfigSnapshot {
	return AssistantConfigSnapshot{Channels: []AssistantChannel{{ID: "custom", Enabled: true, APIKey: "k", BaseURL: "https://example.com/v1", Models: []string{"m"},
		ModelProfiles: []AssistantModelProfile{{Model: "m", Capability: "text", Protocol: "chat-completion",
			CapabilityConfig: &ModelCapabilityConfig{Text: &TextCapabilityConfig{ContextWindow: window, MaxOutputTokens: output}}}}}}}
}

// 保存路径：合法值原样保留，非法值被拒绝并给出可读的提示。
func TestTextCapabilityLimitsAreValidatedOnSave(t *testing.T) {
	for _, c := range []struct {
		name           string
		window, output int
		ok             bool
	}{
		{"未配置", 0, 0, true},
		{"合法", 131072, 4096, true},
		{"输出不小于窗口", 32768, 32768, false},
		{"窗口过小", 100, 0, false},
		{"输出过小", 0, 10, false},
	} {
		saved, err := NormalizeModelCapabilityConfigForModel("text", "chat-completion", "m", &ModelCapabilityConfig{Version: 1,
			Text: &TextCapabilityConfig{ContextWindow: c.window, MaxOutputTokens: c.output, References: TextReferenceConfig{PromptMaxChars: 32000}}})
		if c.ok {
			window, output := assistant.EffectiveModelLimits(c.window, c.output)
			if err != nil || saved == nil || saved.Text.ContextWindow != window || saved.Text.MaxOutputTokens != output {
				t.Errorf("%s: 保存丢失或拒绝了合法值: %+v %v", c.name, saved, err)
			}
			continue
		}
		if err == nil || !strings.Contains(err.Error(), "上下文窗口") {
			t.Errorf("%s: 期望拒绝并提到“上下文窗口”，得到 %v", c.name, err)
		}
	}
}

// 解析路径：值带到 Provider；未配置保持 0；已存的坏值（旧数据或手工改动）拒绝启动且不带出密钥。
func TestAssistantProviderCarriesModelLimits(t *testing.T) {
	provider, reason := ResolveAssistantChannelModel(limitsSnapshot(131072, 4096), "custom::m")
	if reason != "" || provider.ContextWindow != 131072 || provider.MaxOutputTokens != 4096 {
		t.Errorf("配置的值没有带到 Provider: %+v %q", provider, reason)
	}
	provider, reason = ResolveAssistantChannelModel(limitsSnapshot(0, 0), "custom::m")
	if reason != "" || provider.ContextWindow != 128000 || provider.MaxOutputTokens != 16384 {
		t.Errorf("未配置必须解析为明确默认值: %+v %q", provider, reason)
	}
	provider, reason = ResolveAssistantChannelModel(limitsSnapshot(32768, 32768), "custom::m")
	if reason != assistant.ReasonModelLimitsInvalid || provider.APIKey != "" {
		t.Errorf("已存的坏值必须拒绝且不带出凭据: %+v %q", provider, reason)
	}
	if message := AssistantReasonMessage(assistant.ReasonModelLimitsInvalid); !strings.Contains(message, "上下文窗口") {
		t.Errorf("不可用原因缺少可读文案: %q", message)
	}
}
