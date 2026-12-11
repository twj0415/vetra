package bootstrap

import "testing"

func TestRuntimeListensOnlyOnLoopback(t *testing.T) {
	cfg := Config{DataDir: t.TempDir()}
	got, err := cfg.resolve()
	if err != nil || got.ListenAddr != "127.0.0.1:0" {
		t.Fatalf("desktop default listen = %q, error = %v", got.ListenAddr, err)
	}
	for _, addr := range []string{":8080", "0.0.0.0:8080"} {
		cfg.ListenAddr = addr
		if _, err := cfg.resolve(); err == nil {
			t.Errorf("accepted non-loopback address %q", addr)
		}
	}
}
