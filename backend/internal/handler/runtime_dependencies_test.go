package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/task"

	"github.com/gin-gonic/gin"
)

type stubRequestCoordinator struct {
	allowed bool
	retry   time.Duration
	calls   int
}

func (s *stubRequestCoordinator) AllowRequest(context.Context, string, int, time.Duration) (bool, error) {
	s.calls++
	return s.allowed, nil
}

func (s *stubRequestCoordinator) RequestRetryAfter(context.Context, string, time.Duration) time.Duration {
	return s.retry
}

func TestRuntimeDependenciesKeepRoutersIsolated(t *testing.T) {
	gin.SetMode(gin.TestMode)
	allowed := &stubRequestCoordinator{allowed: true}
	blocked := &stubRequestCoordinator{allowed: false, retry: 3 * time.Second}
	newRouter := func(coordinator RequestCoordinator) *gin.Engine {
		router := gin.New()
		router.Use(RuntimeDependenciesMiddleware(RuntimeDependencies{RequestCoordinator: coordinator}))
		router.GET("/limited", func(c *gin.Context) {
			if !enforceRateLimit(c, "test", 1, time.Minute) {
				return
			}
			c.Status(http.StatusNoContent)
		})
		return router
	}
	first := httptest.NewRecorder()
	newRouter(allowed).ServeHTTP(first, httptest.NewRequest(http.MethodGet, "/limited", nil))
	if first.Code != http.StatusNoContent {
		t.Fatalf("allowed router status = %d, want %d", first.Code, http.StatusNoContent)
	}
	second := httptest.NewRecorder()
	newRouter(blocked).ServeHTTP(second, httptest.NewRequest(http.MethodGet, "/limited", nil))
	if second.Code != http.StatusTooManyRequests {
		t.Fatalf("blocked router status = %d, want %d", second.Code, http.StatusTooManyRequests)
	}
	if got := second.Header().Get("Retry-After"); got != "3" {
		t.Fatalf("Retry-After = %q, want 3", got)
	}
	if allowed.calls != 1 || blocked.calls != 1 {
		t.Fatalf("coordinator calls = (%d, %d), want (1, 1)", allowed.calls, blocked.calls)
	}
}

func TestIncompleteRuntimeRegistersNoRoutes(t *testing.T) {
	svc := app.NewLocal(nil, t.TempDir())
	t.Cleanup(func() {
		if err := svc.Close(); err != nil {
			t.Error(err)
		}
	})
	base := defaultRuntimeDependencies(svc)
	for name, remove := range map[string]func(*RuntimeDependencies){
		"coordinator":     func(d *RuntimeDependencies) { d.RequestCoordinator = nil },
		"config":          func(d *RuntimeDependencies) { d.ProviderConfig = nil },
		"assets":          func(d *RuntimeDependencies) { d.Assets = nil },
		"projects":        func(d *RuntimeDependencies) { d.Projects = nil },
		"tasks":           func(d *RuntimeDependencies) { d.Tasks = nil },
		"typed nil tasks": func(d *RuntimeDependencies) { var tasks *task.Service; d.Tasks = tasks },
		"generation":      func(d *RuntimeDependencies) { d.Generation = nil },
		"workflows":       func(d *RuntimeDependencies) { d.TaskWorkflows = nil },
		"replay":          func(d *RuntimeDependencies) { d.TextReplay = nil },
		"eagle":           func(d *RuntimeDependencies) { d.Eagle = nil },
		"diagnostics":     func(d *RuntimeDependencies) { d.Diagnostics = nil },
		"appearance":      func(d *RuntimeDependencies) { d.Appearance = nil },
	} {
		t.Run(name, func(t *testing.T) {
			dependencies := base
			remove(&dependencies)
			router := gin.New()
			if err := RegisterDesktopCanvasAPIWithDependencies(router.Group("/api"), svc, dependencies); err == nil {
				t.Fatal("missing dependency accepted")
			}
			if len(router.Routes()) != 0 {
				t.Fatal("partial routes left after failed assembly")
			}
		})
	}
}
