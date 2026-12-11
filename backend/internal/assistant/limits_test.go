package assistant

import "testing"

func TestValidModelLimitsBoundaries(t *testing.T) {
	for _, c := range []struct {
		name           string
		window, output int
		ok             bool
	}{
		{"未配置", 0, 0, true},
		{"窗口下限", MinContextWindow, 0, true},
		{"窗口低于下限", MinContextWindow - 1, 0, false},
		{"窗口上限", MaxContextWindow, 0, true},
		{"窗口高于上限", MaxContextWindow + 1, 0, false},
		{"输出下限", 0, MinOutputTokens, true},
		{"输出低于下限", 0, MinOutputTokens - 1, false},
		{"输出上限", MaxContextWindow, MaxOutputTokensCap, true},
		{"输出超过默认窗口", 0, DefaultContextWindow, false},
		{"输出高于上限", 0, MaxOutputTokensCap + 1, false},
		{"输出小于窗口", 32768, 8192, true},
		{"输出恰好比窗口小 1", 32768, 32767, true},
		// 宿主每次请求前要求“输入 + 输出预留 < 窗口”，输出不小于窗口时任何请求都会被拒绝。
		{"输出等于窗口", 32768, 32768, false},
		{"输出大于窗口", 32768, 40000, false},
		{"两端都取下限", MinContextWindow, MinOutputTokens, true},
		{"负数窗口", -1, 0, false},
		{"负数输出", 0, -1, false},
	} {
		if got := ValidModelLimits(c.window, c.output); got != c.ok {
			t.Errorf("%s: ValidModelLimits(%d, %d) = %v，期望 %v", c.name, c.window, c.output, got, c.ok)
		}
	}
}

// 指纹决定空闲宿主是否按新配置重建：限制变了指纹必须变，相同配置指纹必须稳定。
func TestFingerprintTracksModelLimits(t *testing.T) {
	base := Provider{ChannelID: "c", Model: "m", BaseURL: "u", Protocol: "p", APIKey: "k"}
	window, output := base, base
	window.ContextWindow = 32768
	output.MaxOutputTokens = 4096
	both := window
	both.MaxOutputTokens = 4096
	seen := map[string]string{}
	for name, provider := range map[string]Provider{"基线": base, "只改窗口": window, "只改输出": output, "两个都改": both} {
		fingerprint := provider.Fingerprint()
		if other, duplicate := seen[fingerprint]; duplicate {
			t.Errorf("%s 与 %s 的指纹相同，宿主不会因此重建", name, other)
		}
		seen[fingerprint] = name
	}
	if base.Fingerprint() != (Provider{ChannelID: "c", Model: "m", BaseURL: "u", Protocol: "p", APIKey: "k"}).Fingerprint() {
		t.Error("相同配置的指纹必须稳定")
	}
}
