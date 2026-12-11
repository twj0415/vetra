package modelcatalog

import "testing"

func TestSystemChannelIDFromBaseURLRequiresExplicitProxyPath(t *testing.T) {
	for _, test := range []struct{ base, want string }{
		{base: "/api/ai/system/channel-1", want: "channel-1"},
		{base: "https://canvas.example.com/api/ai/system/channel-2", want: "channel-2"},
		{base: "/api/ai/system/channel-3/?view=1#settings", want: "channel-3"},
		{base: "https://metaso.cn/api/minimax"},
		{base: "https://gateway.example.com/api/custom"},
		{base: "https://gateway.example.com/api/v1"},
		{base: "/api/channel-1"},
		{base: "https://canvas.example.com/api/channel-1"},
		{base: "https://gateway.example.com/v1?next=/api/ai/system/channel-1"},
		{base: "/api/ai/system/"},
		{base: "/api/ai/system/channel-1/models"},
		{base: "/api/ai/system/channel%2Fmodels"},
		{base: "/api/ai/system/channel%5Cmodels"},
	} {
		t.Run(test.base, func(t *testing.T) {
			if got := SystemChannelIDFromBaseURL(test.base); got != test.want {
				t.Fatalf("SystemChannelIDFromBaseURL(%q) = %q, want %q", test.base, got, test.want)
			}
		})
	}
}

func TestCustomVideoAPIPathUsesDeclaredCapability(t *testing.T) {
	input := TaskInput{
		Mode: "video", Prompt: "test",
		Config: TaskConfig{
			BaseURL: "https://metaso.cn/api/minimax", Model: "MiniMax-H3",
			InterfaceType: "minimax-video", VideoSeconds: "6",
			CapabilityConfig: DefaultModelCapabilityConfigForModel("minimax-video", "MiniMax-H3"),
		},
	}
	if _, err := ValidateConfiguredTask(input, nil); err != nil {
		t.Fatal(err)
	}
	input.Config.VideoSeconds = "999"
	if _, err := ValidateConfiguredTask(input, nil); err == nil {
		t.Fatal("custom channel skipped its declared duration limit")
	}
}
