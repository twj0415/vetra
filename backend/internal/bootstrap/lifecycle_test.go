package bootstrap

import (
	"context"
	"net"
	"testing"
	"time"
)

func TestFailedOpenReleasesWorkspaceForNextAttempt(t *testing.T) {
	cfg := Config{DataDir: t.TempDir(), ShutdownTimeout: time.Second}
	if runtime, err := Open(context.Background(), cfg); err == nil {
		_ = runtime.Close(context.Background())
		t.Fatal("fresh schema unexpectedly accepted without migration")
	}
	cfg.AutoMigrate = true
	runtime, err := Open(context.Background(), cfg)
	if err != nil {
		t.Fatalf("failed assembly retained resources: %v", err)
	}
	if err := runtime.Close(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func TestRuntimeCloseBeforeStartIsFinalAndIdempotent(t *testing.T) {
	runtime, err := Open(context.Background(), Config{DataDir: t.TempDir(), AutoMigrate: true, ShutdownTimeout: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	if err := runtime.Close(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := runtime.Close(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := runtime.Start(); err == nil {
		t.Fatal("closed runtime restarted")
	}
	if runtime.Ready() {
		t.Fatal("closed runtime reports ready")
	}
}

func TestRuntimeCanRetryAfterPortConflict(t *testing.T) {
	occupied, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = occupied.Close() })
	runtime, err := Open(context.Background(), Config{DataDir: t.TempDir(), AutoMigrate: true, ListenAddr: occupied.Addr().String(), ShutdownTimeout: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := runtime.Close(context.Background()); err != nil {
			t.Error(err)
		}
	})
	if err := runtime.Start(); err == nil {
		t.Fatal("occupied address accepted")
	}
	if runtime.BaseURL() != "" || runtime.Ready() {
		t.Fatal("failed start reported available")
	}
	if err := occupied.Close(); err != nil {
		t.Fatal(err)
	}
	if err := runtime.Start(); err != nil {
		t.Fatalf("start could not retry: %v", err)
	}
	if !runtime.Ready() {
		t.Fatal("retry did not become ready")
	}
}
