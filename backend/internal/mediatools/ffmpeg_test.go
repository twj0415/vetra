package mediatools

import (
	"os"
	"path/filepath"
	"testing"
)

func TestBundledFFmpegRelocationAndCLI(t *testing.T) {
	root := filepath.Join(t.TempDir(), "中文 install with spaces")
	want := filepath.Join(root, "media-runtime", "ffmpeg.exe")
	if err := os.MkdirAll(filepath.Dir(want), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(want, []byte("fixture"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, executable := range []string{filepath.Join(root, "vetra.exe"), filepath.Join(root, "cli", "vetra.exe")} {
		if got := bundledFFmpeg(executable); got != want {
			t.Fatalf("bundle resolution: %q != %q", got, want)
		}
	}
}

func TestExplicitFFmpegOverrideDoesNotFallBack(t *testing.T) {
	want := filepath.Join(t.TempDir(), "missing.exe")
	t.Setenv(FFmpegPathEnv, want)
	got, err := ResolveFFmpeg()
	if err != nil || got != want {
		t.Fatalf("override = %q, %v", got, err)
	}
}

func TestNestedFFmpegWinsOverPreservedStandaloneRuntime(t *testing.T) {
	root := filepath.Join(t.TempDir(), "中文 install with spaces")
	legacy := filepath.Join(root, "media-runtime", "ffmpeg.exe")
	want := filepath.Join(root, "agent-host", "media-runtime", "ffmpeg.exe")
	for _, file := range []string{legacy, want} {
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte("fixture"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for _, executable := range []string{filepath.Join(root, "vetra.exe"), filepath.Join(root, "cli", "vetra.exe")} {
		if got := bundledFFmpeg(executable); got != want {
			t.Fatalf("preserved runtime won over update: %q != %q", got, want)
		}
	}
}

func TestExplicitDesktopResourcesLocateEachMediaTool(t *testing.T) {
	root := t.TempDir()
	t.Setenv(DesktopResourceRootEnv, root)
	t.Setenv(FFmpegPathEnv, "")
	t.Setenv(FFprobePathEnv, "")
	dir := filepath.Join(root, "agent-host", "media-runtime")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, tool := range []struct {
		file    string
		resolve func() (string, error)
	}{{"ffmpeg.exe", ResolveFFmpeg}, {"ffprobe.exe", ResolveFFprobe}} {
		if _, err := tool.resolve(); err == nil {
			t.Fatalf("missing %s must not use tools outside the resource root", tool.file)
		}
		want := filepath.Join(dir, tool.file)
		if err := os.WriteFile(want, []byte("fixture"), 0o755); err != nil {
			t.Fatal(err)
		}
		if got, err := tool.resolve(); err != nil || got != want {
			t.Fatalf("%s resolution: %q, %v", tool.file, got, err)
		}
	}
}
