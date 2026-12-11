package desktopcontrol

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestFrameRustPeer(t *testing.T) {
	rustc := os.Getenv("VETRA_TEST_RUSTC")
	if rustc == "" {
		t.Skip("set VETRA_TEST_RUSTC to verify Windows/Rust byte compatibility with the Go codec")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	peer := filepath.Join(t.TempDir(), "frame-peer.exe")
	cmd := exec.CommandContext(ctx, rustc, "--edition=2021", "testdata/frame_peer.rs", "-o", peer)
	cmd.WaitDelay = time.Second
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("compile Rust peer: %v\n%s", err, output)
	}

	want := []byte("{\r\n\"text\":\"\xe4\xb8\xad\xf0\x9f\x8c\x8d\"\n}")
	var input, stderr bytes.Buffer
	if err := WriteFrame(&input, want); err != nil {
		t.Fatal(err)
	}
	cmd = exec.CommandContext(ctx, peer)
	cmd.Stdin, cmd.Stderr, cmd.WaitDelay = &input, &stderr, time.Second
	output, err := cmd.Output()
	if err != nil {
		t.Fatalf("Rust pipe failed: %v\n%s", err, stderr.String())
	}
	if !bytes.Contains(stderr.Bytes(), []byte("rust peer finished")) {
		t.Fatal("Rust diagnostic did not arrive on stderr")
	}
	stream := bytes.NewReader(output)
	for _, expected := range [][]byte{want, []byte("{}")} {
		if got, err := ReadFrame(stream); err != nil || !bytes.Equal(got, expected) {
			t.Fatalf("different bytes from Rust: got %q, err %v", got, err)
		}
	}
	if _, err := ReadFrame(stream); !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("truncated frame from Rust: %v", err)
	}
}
