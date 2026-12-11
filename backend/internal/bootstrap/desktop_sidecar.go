package bootstrap

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync/atomic"

	httptransport "infinite-canvas/backend/internal/transport/http"
)

type desktopHTTPBoundary struct {
	origin, host string
	next         http.Handler
	draining     atomic.Bool
	reads        context.Context
	cancelReads  context.CancelFunc
}

func newDesktopHTTPBoundary(origin, host string, next http.Handler) *desktopHTTPBoundary {
	reads, cancel := context.WithCancel(context.Background())
	return &desktopHTTPBoundary{origin: origin, host: host, next: next, reads: reads, cancelReads: cancel}
}

func (b *desktopHTTPBoundary) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	origins := r.Header.Values("Origin")
	if !isLoopbackRemote(r.RemoteAddr) || r.Host != b.host || len(origins) > 1 || (len(origins) == 1 && origins[0] != b.origin) {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	if b.draining.Load() && r.URL.Path != "/api/health/live" {
		if len(origins) == 1 {
			w.Header().Set("Access-Control-Allow-Origin", b.origin)
			w.Header().Set("Vary", "Origin")
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte(`{"code":503,"data":null,"msg":"Desktop runtime is draining","reason":"desktop_draining"}`))
		return
	}
	if len(origins) == 1 {
		r = httptransport.WithNativeDesktopOrigin(r)
	}
	refPath := "/api" + referenceStoragePath
	if r.Method == http.MethodGet || r.Method == http.MethodHead || r.URL.Path == refPath || strings.HasPrefix(r.URL.Path, refPath+"/") {
		ctx, cancel := context.WithCancel(r.Context())
		stop := context.AfterFunc(b.reads, cancel)
		defer stop()
		defer cancel()
		r = r.WithContext(ctx)
	}
	b.next.ServeHTTP(w, r)
}

func (b *desktopHTTPBoundary) drain() {
	b.draining.Store(true)
	b.cancelReads()
}

func (r *Runtime) WaitDesktopRecovery(ctx context.Context) error { return r.workers.WaitRecovery(ctx) }

func (r *Runtime) DesktopWorkspaceID() string { return r.workspaceID }

func (r *Runtime) DesktopAssistantReady() bool { return r.assistantHost.Running() }

func (r *Runtime) DesktopActiveTasks() int64 { return r.service.ActiveWorkerTasks() }

// BeginDesktopShutdown is irreversible for this child. It stops HTTP admission
// and worker intake before the control peer receives the preparation receipt.
func (r *Runtime) BeginDesktopShutdown() error {
	r.lifecycleMu.Lock()
	defer r.lifecycleMu.Unlock()
	if r.desktopBoundary == nil || r.closed.Load() {
		return errors.New("native desktop runtime is not running")
	}
	r.desktopBoundary.drain()
	r.status.beginDrain()
	r.workers.BeginDrain()
	return nil
}
