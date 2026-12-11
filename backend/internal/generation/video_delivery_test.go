package generation

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"infinite-canvas/backend/internal/outbound"
)

func TestVideoDownloadCredentialsStayAtProviderOrigin(t *testing.T) {
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	for _, format := range []string{"openai", "claude", "gemini"} {
		for _, route := range []string{"same-origin-redirect", "cross-origin-redirect", "direct-external"} {
			t.Run(format+"/"+route, func(t *testing.T) {
				received := make(chan http.Header, 1)
				media := func(w http.ResponseWriter, r *http.Request) {
					received <- r.Header.Clone()
					w.Header().Set("Content-Type", "video/mp4")
					_, _ = w.Write([]byte("video-fixture"))
				}
				external := httptest.NewServer(http.HandlerFunc(media))
				defer external.Close()
				var destination string
				provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if r.URL.Path == "/redirect" {
						http.Redirect(w, r, destination, http.StatusFound)
						return
					}
					media(w, r)
				}))
				defer provider.Close()
				destination = external.URL + "/video"
				if route == "same-origin-redirect" {
					destination = provider.URL + "/video"
				}
				requestURL := provider.URL + "/redirect"
				if route == "direct-external" {
					requestURL = destination
				}
				config := Config{BaseURL: provider.URL, APIFormat: format, APIKey: "synthetic-key", Headers: []outbound.OutboundHeader{{Name: "X-Project-Key", Value: "synthetic-header"}}}
				ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer cancel()
				data, _, err := DownloadVideoResult(ctx, config, requestURL, "existing-task")
				if err != nil || string(data) != "video-fixture" {
					t.Fatalf("download failed: %v", err)
				}
				headers := <-received
				if route == "same-origin-redirect" {
					authHeader := map[string]string{"openai": "Authorization", "claude": "X-Api-Key", "gemini": "X-Goog-Api-Key"}[format]
					if headers.Get(authHeader) == "" || headers.Get("X-Project-Key") != "synthetic-header" {
						t.Fatal("same-origin download lost provider credentials")
					}
					return
				}
				for _, name := range []string{"Authorization", "X-Api-Key", "X-Goog-Api-Key", "X-Project-Key"} {
					if headers.Get(name) != "" {
						t.Errorf("external download received provider header %s", name)
					}
				}
			})
		}
	}
}

func TestVideoDeliveryIdleTimeoutAndCancellation(t *testing.T) {
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	for _, phase := range []string{"headers", "body"} {
		t.Run(phase, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if phase == "body" {
					w.Header().Set("Content-Length", "100")
					_, _ = w.Write([]byte("partial"))
					w.(http.Flusher).Flush()
				}
				<-r.Context().Done()
			}))
			defer server.Close()
			started := time.Now()
			_, _, err := getVideoBinaryWithIdleTimeout(context.Background(), Config{}, server.URL, 100*time.Millisecond)
			if !errors.Is(err, context.DeadlineExceeded) || time.Since(started) > time.Second {
				t.Fatalf("idle timeout err=%v elapsed=%v", err, time.Since(started))
			}
		})
	}
	t.Run("steady transfer exceeds idle duration", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Length", "12")
			for i := 0; i < 12; i++ {
				_, _ = w.Write([]byte("v"))
				w.(http.Flusher).Flush()
				time.Sleep(100 * time.Millisecond)
			}
		}))
		defer server.Close()
		started := time.Now()
		data, _, err := getVideoBinaryWithIdleTimeout(context.Background(), Config{}, server.URL, 300*time.Millisecond)
		if err != nil || len(data) != 12 || time.Since(started) < 300*time.Millisecond {
			t.Fatalf("steady download len=%d err=%v elapsed=%v", len(data), err, time.Since(started))
		}
	})
	t.Run("cancel stops without backup", func(t *testing.T) {
		var backup atomic.Int32
		started := make(chan struct{})
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Query().Get("delivery") == "backup" {
				backup.Add(1)
				return
			}
			close(started)
			<-r.Context().Done()
		}))
		defer server.Close()
		ctx := context.Background()
		ctx, cancel := context.WithCancel(ctx)
		go func() { <-started; cancel() }()
		_, _, err := RunVideoDownload(ctx, "original", DefaultVideoPollPolicy(), videoResultDownloader(Config{BaseURL: server.URL}, server.URL+"/original", "original"))
		if !errors.Is(err, context.Canceled) || backup.Load() != 0 {
			t.Fatalf("cancel err=%v backup=%d", err, backup.Load())
		}
	})
}

func TestVideoRenewalRedirectRetainsSSRFGuard(t *testing.T) {
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/fresh" {
			http.Redirect(w, r, "http://169.254.169.254/private", http.StatusFound)
			return
		}
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer server.Close()
	config := Config{BaseURL: server.URL}
	download := videoResultDownloader(config, server.URL+"/original", "original", func(context.Context) (string, error) { return server.URL + "/fresh", nil })
	ctx := context.Background()
	_, _, err := download(ctx)
	if err == nil {
		t.Fatal("renewed redirect bypassed SSRF guard")
	}
	if retry, _ := RetryableVideoPollError(ctx, err); retry {
		t.Fatal("unsafe redirect classified as a transient transfer failure")
	}
}

type queuedVideoDownloadLimits struct{ stubLimits }

func (queuedVideoDownloadLimits) AcquireChannelSlot(ctx context.Context, _, _ string, _ time.Duration) (func(), int, error) {
	if err := SleepContext(ctx, 250*time.Millisecond); err != nil {
		return nil, 0, err
	}
	return func() {}, 1, nil
}

func TestVideoIdleTimerStartsAfterChannelAdmission(t *testing.T) {
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("complete video"))
	}))
	defer server.Close()
	ctx := WithRuntime(context.Background(), Runtime{Limits: queuedVideoDownloadLimits{}, Call: CallMeta{RequestKind: "download"}})
	data, _, err := getVideoBinaryWithIdleTimeout(ctx, Config{}, server.URL, 100*time.Millisecond)
	if err != nil || string(data) != "complete video" {
		t.Fatalf("local queue triggered media timeout: bytes=%q err=%v", data, err)
	}
}

type deliveryCircuitLimits struct {
	stubLimits
	checks, results, acquired, released int
}

func (l *deliveryCircuitLimits) CircuitOpen(context.Context, string) (bool, error) {
	l.checks++
	return true, nil
}

func (l *deliveryCircuitLimits) RecordChannelResult(context.Context, string, bool) error {
	l.results++
	return nil
}

func (l *deliveryCircuitLimits) AcquireChannelSlot(context.Context, string, string, time.Duration) (func(), int, error) {
	l.acquired++
	return func() { l.released++ }, 1, nil
}

func TestCompletedVideoDownloadDoesNotUseGenerationCircuit(t *testing.T) {
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	for _, status := range []int{200, 503} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			hits := 0
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				hits++
				w.WriteHeader(status)
			}))
			defer server.Close()
			limits := &deliveryCircuitLimits{}
			ctx := WithRuntime(context.Background(), Runtime{Limits: limits, Call: CallMeta{ChannelID: "video", RequestKind: "download"}})
			_, _, err := GetBinary(ctx, Config{BaseURL: server.URL}, "/videos/original/content")
			if (err != nil) != (status != 200) || hits != 1 || limits.checks != 0 || limits.results != 0 || limits.acquired != 1 || limits.released != 1 {
				t.Fatalf("download err=%v hits=%d limits=%+v", err, hits, limits)
			}
			_, _, err = GetBinary(WithRequestKind(ctx, "poll"), Config{BaseURL: server.URL}, "/videos/original")
			if err == nil || hits != 1 || limits.checks != 1 || limits.acquired != 1 {
				t.Fatalf("generation circuit no longer protects polling: %v %+v", err, limits)
			}
		})
	}
}
