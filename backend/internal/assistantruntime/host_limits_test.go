package assistantruntime

import "testing"

// 只在配置了才下发：0 表示沿用宿主默认，不能把开发者手动设置的环境变量覆盖成空。
func TestModelLimitsReachHostEnvironmentOnlyWhenConfigured(t *testing.T) {
	host := New(Options{DataDir: t.TempDir()})
	pin := testPin("http://127.0.0.1:18090/api", "")

	configured := testProvider()
	configured.ContextWindow, configured.MaxOutputTokens = 131072, 4096
	env := host.buildEnv(configured, pin)
	if got := envValue(env, "VETRA_AGENT_CONTEXT_WINDOW"); got != "131072" {
		t.Errorf("窗口环境变量 = %q", got)
	}
	if got := envValue(env, "VETRA_AGENT_MAX_TOKENS"); got != "4096" {
		t.Errorf("输出上限环境变量 = %q", got)
	}

	t.Setenv("VETRA_AGENT_CONTEXT_WINDOW", "65536")
	t.Setenv("VETRA_AGENT_MAX_TOKENS", "2048")
	env = host.buildEnv(testProvider(), pin)
	if got := envValue(env, "VETRA_AGENT_CONTEXT_WINDOW"); got != "65536" {
		t.Errorf("未配置时必须保留继承来的窗口，得到 %q", got)
	}
	if got := envValue(env, "VETRA_AGENT_MAX_TOKENS"); got != "2048" {
		t.Errorf("未配置时必须保留继承来的输出上限，得到 %q", got)
	}

	env = host.buildEnv(configured, pin)
	if got := envValue(env, "VETRA_AGENT_CONTEXT_WINDOW"); got != "131072" {
		t.Errorf("已配置的值必须压过继承值，得到 %q", got)
	}
}
