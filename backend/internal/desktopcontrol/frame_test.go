package desktopcontrol

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"testing"
	"testing/iotest"
	"time"
)

func TestFramesPreserveBytesAcrossFragmentedReadsAndWrites(t *testing.T) {
	want := []string{"{\r\n\"text\":\"\xe4\xb8\xad\xf0\x9f\x8c\x8d\"\n}", `{"escaped":"\u0000\n"}`}
	var pipe bytes.Buffer
	for _, body := range want {
		if err := WriteFrame(fragmentWriter{&pipe}, []byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	reader := iotest.OneByteReader(&pipe)
	for _, body := range want {
		got, err := ReadFrame(reader)
		if err != nil || string(got) != body {
			t.Fatalf("frame mismatch: %q, %v", got, err)
		}
	}
	if _, err := ReadFrame(reader); err != io.EOF {
		t.Fatalf("end of stream: %v", err)
	}
}

func TestReadFrameRejectsMalformedInput(t *testing.T) {
	for _, tc := range []struct {
		name  string
		input []byte
		want  error
	}{
		{"empty", nil, io.EOF},
		{"partial header", []byte{0, 0, 0}, io.ErrUnexpectedEOF},
		{"missing body", wire(1, ""), io.ErrUnexpectedEOF},
		{"partial body", wire(3, "{}"), io.ErrUnexpectedEOF},
		{"zero size", wire(0, ""), ErrFrameSize},
		{"above cap", wire(MaxFrameBytes+1, ""), ErrFrameSize},
		{"integer limit", wire(^uint32(0), ""), ErrFrameSize},
		{"invalid UTF-8", wire(3, "\"\xff\""), ErrFrameJSON},
		{"invalid JSON", wire(1, "{"), ErrFrameJSON},
		{"two JSON values", wire(4, "{}{}"), ErrFrameJSON},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body, err := ReadFrame(bytes.NewReader(tc.input))
			if body != nil || !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
		})
	}
}

func TestFrameSizeBoundary(t *testing.T) {
	largest := `"` + strings.Repeat("a", MaxFrameBytes-2) + `"`
	var buf bytes.Buffer
	if err := WriteFrame(&buf, []byte(largest)); err != nil {
		t.Fatal(err)
	}
	got, err := ReadFrame(&buf)
	if err != nil || string(got) != largest {
		t.Fatalf("maximum frame failed: length %d, %v", len(got), err)
	}
	if err := WriteFrame(&buf, []byte(largest+" ")); !errors.Is(err, ErrFrameSize) || buf.Len() != 0 {
		t.Fatalf("oversized frame: wrote %d bytes, %v", buf.Len(), err)
	}
}

func TestWriteFrameRejectsInvalidJSONAndStalledWriter(t *testing.T) {
	var buf bytes.Buffer
	if err := WriteFrame(&buf, []byte("{secret")); err != ErrFrameJSON || buf.Len() != 0 {
		t.Fatalf("invalid payload: wrote %d bytes, %v", buf.Len(), err)
	}
	if err := WriteFrame(stalledWriter{}, []byte("{}")); err != io.ErrShortWrite {
		t.Fatalf("stalled writer: %v", err)
	}
}

func TestFrameSubprocess(t *testing.T) {
	if os.Getenv("VETRA_TEST_CONTROL_PIPE_CHILD") == "1" {
		fmt.Fprintln(os.Stderr, "child diagnostic")
		for {
			p, err := ReadFrame(os.Stdin)
			switch err {
			case io.EOF:
				os.Exit(0)
			case nil:
				if WriteFrame(os.Stdout, p) != nil {
					os.Exit(3)
				}
			default:
				fmt.Fprintln(os.Stderr, "control channel rejected")
				os.Exit(2)
			}
		}
	}
	valid := append(wire(12, "{\r\n\"id\":42\n}"), wire(2, "{}")...)
	for _, tc := range []struct {
		name     string
		trailer  []byte
		exitCode int
	}{
		{"clean EOF", nil, 0},
		{"partial body", wire(8, "{}"), 2},
		{"invalid then valid", append(wire(1, "{"), wire(2, "{}")...), 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
			defer cancel()
			cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestFrameSubprocess$")
			cmd.Env = append(os.Environ(), "VETRA_TEST_CONTROL_PIPE_CHILD=1")
			cmd.Stdin = bytes.NewReader(append(bytes.Clone(valid), tc.trailer...))
			cmd.WaitDelay = time.Second
			var stderr bytes.Buffer
			cmd.Stderr = &stderr
			got, err := cmd.Output()
			code := 0
			if err != nil {
				var exitErr *exec.ExitError
				if !errors.As(err, &exitErr) || ctx.Err() != nil {
					t.Fatalf("subprocess: %v, context: %v", err, ctx.Err())
				}
				code = exitErr.ExitCode()
			}
			if code != tc.exitCode || !bytes.Equal(got, valid) || !strings.Contains(stderr.String(), "child diagnostic") {
				t.Fatalf("exit %d, stdout %x, stderr %q", code, got, stderr.String())
			}
		})
	}
}

func wire(size uint32, body string) []byte {
	return append(binary.BigEndian.AppendUint32(nil, size), body...)
}

type fragmentWriter struct{ io.Writer }

func (w fragmentWriter) Write(p []byte) (int, error) { return w.Writer.Write(p[:1]) }

type stalledWriter struct{}

func (stalledWriter) Write([]byte) (int, error) { return 0, nil }
