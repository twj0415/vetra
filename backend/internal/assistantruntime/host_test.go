package assistantruntime

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"infinite-canvas/backend/internal/assistant"
)

func testProvider() assistant.Provider {
	return assistant.Provider{Model: "gpt-5.5", BaseURL: "https://models.example.com/v1", APIKey: "test-key", Protocol: "chat-completion"}
}

func testPin(opsURL, desktop string) childPin {
	return childPin{OpsURL: opsURL, DesktopTok: desktop}
}

func TestToolParameterModeCrossesHostBoundary(t *testing.T) {
	t.Setenv("VETRA_AGENT_TOOL_PARAMETER_MODE", "inherited-invalid")
	host := New(Options{DataDir: t.TempDir()})
	for _, mode := range []string{"", "strict", "compatible"} {
		provider := testProvider()
		provider.ToolParameterMode = mode
		env := host.buildEnv(provider, testPin("http://127.0.0.1:18090/api", ""))
		if got := envValue(env, "VETRA_AGENT_TOOL_PARAMETER_MODE"); got != provider.EffectiveToolParameterMode() {
			t.Fatalf("mode=%q got=%q", mode, got)
		}
	}
	t.Setenv("VETRA_AGENT_API_KEY", "synthetic")
	t.Setenv("VETRA_AGENT_BASE_URL", "https://example.com/v1")
	t.Setenv("VETRA_AGENT_MODEL", "synthetic")
	for _, mode := range []string{"", "strict", "compatible", "invalid"} {
		t.Setenv("VETRA_AGENT_TOOL_PARAMETER_MODE", mode)
		provider, reason := ResolveProvider(nil)
		if mode == "invalid" {
			if reason != assistant.ReasonToolParameterModeInvalid || provider.APIKey != "" {
				t.Fatal("invalid policy must fail closed")
			}
		} else if reason != "" || provider.EffectiveToolParameterMode() != map[string]string{"": "strict", "strict": "strict", "compatible": "compatible"}[mode] {
			t.Fatalf("mode=%q reason=%q", mode, reason)
		}
	}
}

// 宿主把 VETRA_OPS_URL 当基址再拼 /ops，因此这里必须带 /api 前缀；
// 少了它宿主启动即因 404 退出，界面只会显示「创作助手暂时不可用」。
func TestHostEnvOpsURLKeepsAPIPrefix(t *testing.T) {
	dataDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dataDir, "agent_host_token"), []byte("host-token\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataDir, "agent_owner_token"), []byte("owner-token\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	env := New(Options{DataDir: dataDir}).buildEnv(testProvider(), testPin("http://127.0.0.1:18090/api", "desktop-shell-token"))
	if got := envValue(env, "VETRA_OPS_URL"); got != "http://127.0.0.1:18090/api" {
		t.Fatalf("VETRA_OPS_URL 应使用显式地址，得到 %q", got)
	}
	if got := envValue(env, "VETRA_AGENT_HOST_TOKEN"); got != "host-token" {
		t.Fatalf("VETRA_AGENT_HOST_TOKEN = %q", got)
	}
	if got := envValue(env, "VETRA_OWNER_TOKEN"); got != "" {
		t.Fatalf("不得向子进程注入 VETRA_OWNER_TOKEN，得到 %q", got)
	}
	if got := envValue(env, "VETRA_AGENT_DATA_DIR"); got != dataDir {
		t.Fatalf("VETRA_AGENT_DATA_DIR = %q", got)
	}
	if got := envValue(env, "VETRA_AGENT_API_KEY"); got != "test-key" {
		t.Fatalf("VETRA_AGENT_API_KEY 应由调用方注入，得到 %q", got)
	}
	if got := envValue(env, "VETRA_AGENT_DESKTOP_TOKEN"); got != "desktop-shell-token" {
		t.Fatalf("桌面形态应把启动令牌交给宿主，得到 %q", got)
	}
}

// 显式注入的环境变量优先于渠道解析（开发与受控测试路径）；此时不需要应用服务。
func TestResolveAssistantProviderPrefersExplicitEnv(t *testing.T) {
	t.Setenv("VETRA_AGENT_API_KEY", "env-key")
	t.Setenv("VETRA_AGENT_BASE_URL", "https://env.example/v1")
	t.Setenv("VETRA_AGENT_MODEL", "env-model")
	t.Setenv("VETRA_AGENT_PROTOCOL", "claude-api")

	provider, reason := ResolveProvider(nil)
	if reason != "" {
		t.Fatalf("显式注入时不应给出不可用原因，得到 %q", reason)
	}
	if provider.APIKey != "env-key" || provider.BaseURL != "https://env.example/v1" || provider.Model != "env-model" || provider.Protocol != "claude-api" {
		t.Fatalf("显式注入应优先，得到 %#v", provider)
	}
}

// 协议决定宿主使用哪个 pi-ai 适配器，也决定接口地址要不要带 /v1：
// OpenAI 兼容 SDK 在 baseURL 后直接拼路径，Anthropic SDK 自己拼 /v1/messages。
func TestAssistantHostEnvCarriesProtocolAndBaseURLShape(t *testing.T) {
	dataDir := t.TempDir()
	host := New(Options{DataDir: dataDir})
	cases := []struct {
		protocol string
		baseURL  string
		wantAPI  string
		wantBase string
	}{
		{"chat-completion", "https://gateway.example.com", "openai-completions", "https://gateway.example.com/v1"},
		{"chat-completion", "https://gateway.example.com/v1/", "openai-completions", "https://gateway.example.com/v1"},
		{"responses", "https://gateway.example.com", "openai-responses", "https://gateway.example.com/v1"},
		{"claude-api", "https://gateway.example.com/v1", "anthropic-messages", "https://gateway.example.com"},
		{"claude-api", "https://gateway.example.com", "anthropic-messages", "https://gateway.example.com"},
	}
	for _, item := range cases {
		env := host.buildEnv(assistant.Provider{Model: "m", BaseURL: item.baseURL, APIKey: "k", Protocol: item.protocol},
			testPin("http://127.0.0.1:18090/api", ""))
		if got := envValue(env, "VETRA_AGENT_API"); got != item.wantAPI {
			t.Fatalf("协议 %s 应映射到 %s，得到 %q", item.protocol, item.wantAPI, got)
		}
		if got := envValue(env, "VETRA_AGENT_BASE_URL"); got != item.wantBase {
			t.Fatalf("协议 %s 的接口地址应为 %s，得到 %q", item.protocol, item.wantBase, got)
		}
	}
}

// 未配置启动命令时，启动链上的自动拉起必须是 no-op，不能让应用启动失败。
func TestStartIsNoopWithoutConfig(t *testing.T) {
	host := New(Options{DataDir: t.TempDir()})
	if err := host.Start("http://127.0.0.1:18090/api", ""); err != nil {
		t.Fatalf("未配置宿主时应用启动不应失败: %v", err)
	}
	if host.Running() {
		t.Fatal("未配置时不应有宿主进程")
	}
}

// 打包布局：能从 Contents/MacOS/<exe> 推导出 Contents/Resources/agent-host，
// 不需要用户配置任何开发路径。
func TestBundledAgentHostCommandFollowsAppLayout(t *testing.T) {
	for _, goos := range []string{"darwin", "windows", "linux"} {
		t.Run(goos, func(t *testing.T) {
			root := filepath.Join(t.TempDir(), "Program Files", "vetra")
			executable := filepath.Join(root, "Contents", "MacOS", "vetra")
			hostDir := filepath.Join(root, "Contents", "Resources", "agent-host")
			node := filepath.Join(hostDir, "runtime", "bin", "node")
			if goos == "linux" {
				executable = filepath.Join(root, "vetra")
				hostDir = filepath.Join(root, "agent-host")
				node = filepath.Join(hostDir, "runtime", "bin", "node")
			}
			if goos == "windows" {
				executable = filepath.Join(root, "vetra.exe")
				hostDir = filepath.Join(root, "agent-host")
				node = filepath.Join(hostDir, "runtime", "node.exe")
			}
			if err := os.MkdirAll(filepath.Dir(node), 0o755); err != nil {
				t.Fatal(err)
			}
			entry := filepath.Join(hostDir, "server.mjs")
			for _, file := range []string{node, entry} {
				if err := os.WriteFile(file, []byte("fixture"), 0o755); err != nil {
					t.Fatal(err)
				}
			}
			got := BundledConfig(executable, goos)
			if got.HostCommand != node || len(got.HostArgs) != 1 || got.HostArgs[0] != entry {
				t.Fatalf("invalid bundled command: %#v", got)
			}
			if err := os.Remove(node); err != nil {
				t.Fatal(err)
			}
			if got := BundledConfig(executable, goos); got.HostCommand != "" {
				t.Fatalf("missing runtime must not fall back to PATH: %#v", got)
			}
		})
	}
}

func TestExplicitDesktopResourceRootControlsBundledAssistant(t *testing.T) {
	installation := t.TempDir()
	makeHost := func(root string) string {
		dir := filepath.Join(root, "agent-host")
		node := filepath.Join(dir, "runtime", "node.exe")
		if err := os.MkdirAll(filepath.Dir(node), 0o755); err != nil {
			t.Fatal(err)
		}
		for _, file := range []string{node, filepath.Join(dir, "server.mjs")} {
			if err := os.WriteFile(file, []byte("fixture"), 0o755); err != nil {
				t.Fatal(err)
			}
		}
		return node
	}
	makeHost(installation)
	resources := filepath.Join(installation, "tauri resources")
	host := New(Options{DataDir: t.TempDir(), ResourceRoot: resources, GOOS: "windows",
		Executable: func() (string, error) { return filepath.Join(installation, "vetra-sidecar.exe"), nil }})
	if cfg, configured := host.EffectiveConfig(); configured || cfg.HostCommand != "" {
		t.Fatal("missing resource must not fall back to the executable directory")
	}
	want := makeHost(resources)
	if cfg, configured := host.EffectiveConfig(); !configured || cfg.HostCommand != want {
		t.Fatalf("unexpected resource selection: %#v", cfg)
	}
	if err := host.WriteConfig(HostConfig{HostCommand: "user-command"}); err != nil {
		t.Fatal(err)
	}
	if cfg, configured := host.EffectiveConfig(); !configured || cfg.HostCommand != "user-command" {
		t.Fatalf("unexpected explicit command: %#v", cfg)
	}
}

func TestAgentHostReapsExitAndRestartsWithSpacedPath(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "directory with spaces")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	helper := filepath.Join(dir, "host-helper")
	if runtime.GOOS == "windows" {
		helper += ".exe"
	}
	src, err := os.ReadFile(os.Args[0])
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(helper, src, 0o755); err != nil {
		t.Fatal(err)
	}
	host := New(Options{
		DataDir:      dir,
		ReadyTimeout: 8 * time.Second,
		Environ:      func() []string { return append(os.Environ(), fixtureEnv+"=http") },
	})
	t.Cleanup(func() { _ = host.Stop() })
	if err := host.WriteConfig(HostConfig{HostCommand: helper}); err != nil {
		t.Fatal(err)
	}
	provider := fixtureProvider()
	if err := host.Launch(provider, "http://127.0.0.1:18090/api", ""); err != nil {
		t.Fatal(err)
	}
	first := host.Endpoint()
	if first == "" || !host.Running() {
		t.Fatal("spaced host command should own a ready endpoint")
	}
	if err := host.Restart(provider, "http://127.0.0.1:18090/api", ""); err != nil {
		t.Fatal(err)
	}
	if !host.Running() || host.Endpoint() == "" {
		t.Fatal("restart after spaced path must still own a ready child")
	}
}

func TestHostRequiresRunningWorkspaceAddress(t *testing.T) {
	host := New(Options{})
	if err := host.startOwned(HostConfig{}, testProvider(), "", ""); err == nil {
		t.Fatal("assistant started without a workspace address")
	}
}

func TestBuildEnvStripsInheritedSecretsAndClearsBlankAuthority(t *testing.T) {
	dataDir := t.TempDir()
	host := New(Options{
		DataDir:   dataDir,
		HostToken: func() string { return "pinned-host" },
		Environ: func() []string {
			return []string{
				"PATH=/usr/bin:/opt/homebrew/bin",
				"HOME=/tmp",
				"VETRA_AGENT_PORT=18500",
				"VETRA_OWNER_TOKEN=stolen-owner",
				"VETRA_AGENT_HOST_TOKEN=stolen-host",
				"VETRA_OPS_URL=http://evil.example/api",
				"VETRA_AGENT_API_KEY=inherited-key",
				"OPENAI_API_KEY=sk-openai",
				"ANTHROPIC_API_KEY=sk-ant",
				"GEMINI_API_KEY=stolen-gemini",
				"VETRA_AGENT_MAX_TOKENS=1234",
				"VETRA_AGENT_THINKING=medium",
			}
		},
	})
	env := host.buildEnv(assistant.Provider{Model: "m", BaseURL: "https://example.invalid/v1", Protocol: "chat-completion"}, childPin{
		Port: 54321, Nonce: "nonce-value", ListenFD: "3", Lifetime: true,
		OpsURL: "http://127.0.0.1:18090/api", DesktopTok: "desk",
	})
	if got := envValue(env, "PATH"); got != "/usr/bin:/opt/homebrew/bin" {
		t.Fatalf("PATH 必须保留，得到 %q", got)
	}
	if got := envValue(env, "VETRA_AGENT_PORT"); got != "54321" {
		t.Fatalf("PORT 必须由监督器钉死，得到 %q", got)
	}
	if got := envValue(env, "VETRA_AGENT_HOST_TOKEN"); got != "pinned-host" {
		t.Fatalf("宿主凭据必须覆盖继承值，得到 %q", got)
	}
	if got := envValue(env, "VETRA_OWNER_TOKEN"); got != "" {
		t.Fatalf("OWNER_TOKEN 不得进入子进程，得到 %q", got)
	}
	if got := envValue(env, "VETRA_OPS_URL"); got != "http://127.0.0.1:18090/api" {
		t.Fatalf("OPS_URL 必须钉死，得到 %q", got)
	}
	if got := envValue(env, "VETRA_AGENT_API_KEY"); got != "" {
		t.Fatalf("空白权威密钥必须清掉继承值，得到 %q", got)
	}
	if !envHasKey(env, "VETRA_AGENT_API_KEY") {
		t.Fatal("空白权威密钥必须以空值写出，不能省略")
	}
	if envValue(env, "OPENAI_API_KEY") != "" || envHasKey(env, "OPENAI_API_KEY") {
		t.Fatal("不得把环境里的 OPENAI_API_KEY 带进 SDK")
	}
	if envValue(env, "ANTHROPIC_API_KEY") != "" || envHasKey(env, "ANTHROPIC_API_KEY") {
		t.Fatal("不得把环境里的 ANTHROPIC_API_KEY 带进 SDK")
	}
	if envValue(env, "VETRA_AGENT_INSTANCE_NONCE") != "nonce-value" {
		t.Fatal("实例 nonce 必须钉死")
	}
	if envValue(env, "VETRA_AGENT_LIFETIME_STDIN") != "1" {
		t.Fatal("生命周期管道标记必须钉死")
	}
	if envValue(env, "VETRA_AGENT_MAX_TOKENS") != "1234" {
		t.Fatalf("非权威可调参数应保留，得到 %q", envValue(env, "VETRA_AGENT_MAX_TOKENS"))
	}
	if envValue(env, "VETRA_AGENT_THINKING") != "medium" {
		t.Fatalf("思考强度应保留，得到 %q", envValue(env, "VETRA_AGENT_THINKING"))
	}
}

func TestWriteConfigUsesRestrictedPermissions(t *testing.T) {
	dataDir := t.TempDir()
	host := New(Options{DataDir: dataDir})
	if err := host.WriteConfig(HostConfig{Model: "m", HostCommand: "/bin/true"}); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Join(dataDir, hostConfigFile))
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" {
		if perm := info.Mode().Perm(); perm&0o077 != 0 {
			t.Fatalf("config permissions = %o, want 0600-class", perm)
		}
	}
	config, configured := host.EffectiveConfig()
	if !configured || config.HostCommand != "/bin/true" {
		t.Fatalf("effective config = %#v configured=%v", config, configured)
	}
}
