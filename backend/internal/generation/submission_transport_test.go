package generation

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func stalledTLS(t *testing.T) (string, func()) {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		c, err := l.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		<-done
	}()
	return "https://" + l.Addr().String(), func() { close(done); l.Close() }
}

func TestVideoSubmissionBeforeTLSConnectionIsRetryable(t *testing.T) {
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	address, closeServer := stalledTLS(t)
	defer closeServer()
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
	defer cancel()
	receipts := &recordingReceipts{}
	ctx = WithRuntime(ctx, Runtime{Receipts: receipts})
	err := PostJSONWithSubmissionKey(ctx, Config{BaseURL: address}, "/videos", map[string]string{"model": "test"}, &map[string]any{})
	err = UncertainVideoSubmission(ctx, err) // Same outer wrapper as RunSeedanceVideosTask.
	failure := ClassifyError(err)
	if failure.Uncertain || !failure.Retryable || failure.Category != CategoryRequestNotSent {
		t.Fatalf("pre-connection error must allow retry: err=%v failure=%+v", err, failure)
	}
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("cause lost: %v", err)
	}
	seen := receipts.snapshot()
	if len(seen) != 1 || seen[0].Dispatched || seen[0].TransportPhase != "tls" || seen[0].TransportRoute != "direct" {
		t.Fatalf("unsent request marked dispatched: %+v", seen)
	}
}

func TestVideoSubmissionExplicitModelRejectionIsNotUncertain(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		rejected   bool
	}{
		{"unavailable-model", `{"error":{"code":"model_not_found","message":"分组 企业 下模型 grok-imagine-video-1.5 无可用渠道（distributor）"}}`, true},
		{"video-queue-full", `{"error":{"code":"video_queue_full","message":"video queue is full, please retry later"}}`, true},
		{"video-queue-full-with-task", `{"error":{"code":"video_queue_full","message":"video queue is full, please retry later","task_id":"existing-task"}}`, false},
		{"generic-unavailable", `{"error":{"code":"service_unavailable"}}`, false},
		{"text-only", `model_not_found`, false},
		{"lost-response", `{"error":{"code":"do_request_failed"}}`, false},
		{"has-task", `{"error":{"code":"model_not_found","task_id":"existing-task"}}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := HTTPError{StatusCode: http.StatusServiceUnavailable, Body: tc.body}
			failure := ClassifyError(UncertainVideoSubmission(context.Background(), err))
			if SafeRouteRejection(err) != tc.rejected || failure.Uncertain == tc.rejected {
				t.Fatalf("incorrect submission classification: %+v", failure)
			}
			if tc.name == "video-queue-full" && (failure.Category != CategoryConcurrency || failure.Reason != "视频生成服务队列已满" || !strings.Contains(failure.Action, "没有创建任务")) {
				t.Fatalf("queue rejection lost its actionable diagnosis: %+v", failure)
			}
		})
	}
}

func TestVideoSubmissionAfterRequestOrRedirectRemainsUncertain(t *testing.T) {
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	stalled, closeServer := stalledTLS(t)
	defer closeServer()
	for _, redirect := range []bool{false, true} {
		t.Run(map[bool]string{false: "response-lost", true: "redirect-tls-failure"}[redirect], func(t *testing.T) {
			var hits atomic.Int32
			done := make(chan struct{})
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				hits.Add(1)
				if redirect {
					http.Redirect(w, r, stalled+"/result", http.StatusFound)
					return
				}
				select {
				case <-r.Context().Done():
				case <-done:
				}
			}))
			defer server.Close()
			defer close(done)
			ctx, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
			defer cancel()
			receipts := &recordingReceipts{}
			ctx = WithRuntime(ctx, Runtime{Receipts: receipts})
			req, _ := http.NewRequestWithContext(ctx, http.MethodPost, server.URL+"/videos", strings.NewReader(`{"model":"test"}`))
			_, _, err := DoBinary(req)
			failure := ClassifyError(UncertainVideoSubmission(ctx, err))
			if hits.Load() != 1 || !failure.Uncertain || failure.Retryable {
				t.Fatalf("accepted request lost protection: hits=%d err=%v failure=%+v", hits.Load(), err, failure)
			}
			seen := receipts.snapshot()
			if len(seen) != 1 || !seen[0].Dispatched {
				t.Fatalf("prior connection lost on redirect: %+v", seen)
			}
		})
	}
}

// cutOffUploadServer reads the start of the body and drops the connection
// without a response, like a proxy or gateway closing a slow upload.
func cutOffUploadServer(t *testing.T) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.CopyN(io.Discard, r.Body, 64<<10)
		if conn, _, err := w.(http.Hijacker).Hijack(); err == nil {
			_ = conn.Close()
		}
	}))
}

func TestSubmissionCutOffBeforeBodyWasWrittenIsNotSent(t *testing.T) {
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	server := cutOffUploadServer(t)
	defer server.Close()
	body := make([]byte, 32<<20)
	for _, tc := range []struct {
		name    string
		body    io.Reader
		notSent bool
	}{
		{name: "in-memory", body: bytes.NewReader(body), notSent: true},
		// A streamed body can fail after its last byte, so an unfinished write proves nothing.
		{name: "streamed", body: io.NopCloser(bytes.NewReader(body))},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			receipts := &recordingReceipts{}
			ctx = WithRuntime(ctx, Runtime{Receipts: receipts})
			req, _ := http.NewRequestWithContext(ctx, http.MethodPost, server.URL+"/v1/images/generations", tc.body)
			_, _, err := DoBinary(req)
			if err == nil || errors.Is(err, context.DeadlineExceeded) {
				t.Fatalf("server did not cut the upload off: %v", err)
			}
			var notSent RequestNotSentError
			if errors.As(err, &notSent) != tc.notSent {
				t.Fatalf("unsent proof = %v, want %v: %v", !tc.notSent, tc.notSent, err)
			}
			if failure := ClassifyError(UncertainVideoSubmission(ctx, err)); tc.notSent && (failure.Uncertain || !failure.Retryable || failure.Category != CategoryRequestNotSent) {
				t.Fatalf("cut-off upload must allow retry: %+v", failure)
			}
			seen := receipts.snapshot()
			if len(seen) != 1 || !seen[0].Dispatched || seen[0].TransportPhase != "request" {
				t.Fatalf("cut-off evidence lost: %+v", seen)
			}
		})
	}
}
