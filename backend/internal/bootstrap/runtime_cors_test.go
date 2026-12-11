package bootstrap

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestDesktopCORSAllowsModelRelayPreflight(t *testing.T) {
	router := gin.New()
	router.Use(desktopCORSMiddleware(TauriWindowsOrigin))
	forwarded := false
	router.POST("/api/ai/custom", func(c *gin.Context) {
		forwarded = true
		c.Status(http.StatusNoContent)
	})
	for _, origin := range []string{TauriWindowsOrigin} {
		t.Run(origin, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodOptions, "/api/ai/custom", nil)
			request.Header.Set("Origin", origin)
			requested := []string{"authorization", "content-type", "x-desktop-token", "x-canvas-upstream-url", "x-canvas-upstream-format", "x-canvas-upstream-base-url", "x-canvas-upstream-headers"}
			request.Header.Set("Access-Control-Request-Method", "POST")
			request.Header.Set("Access-Control-Request-Headers", strings.Join(requested, ","))
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			if response.Code != http.StatusNoContent || forwarded {
				t.Fatalf("preflight must finish without invoking the relay: status=%d forwarded=%v", response.Code, forwarded)
			}
			if response.Header().Get("Access-Control-Allow-Origin") != origin || response.Header().Get("Access-Control-Allow-Credentials") != "true" {
				t.Fatal("desktop origin and credential policy were not retained")
			}
			allowed := map[string]bool{}
			for _, name := range strings.Split(response.Header().Get("Access-Control-Allow-Headers"), ",") {
				allowed[strings.ToLower(strings.TrimSpace(name))] = true
			}
			for _, name := range requested {
				if !allowed[name] {
					t.Errorf("browser will block model relay header %q", name)
				}
			}
		})
	}
}

func TestDesktopCORSExposesAssistantAdmissionReceipt(t *testing.T) {
	router := gin.New()
	router.Use(desktopCORSMiddleware(TauriWindowsOrigin))
	router.POST("/api/assistant/chat", func(c *gin.Context) {
		c.Header("X-vetra-Turn-Admission", "admitted")
		c.Header("X-vetra-Turn-Id", "original-turn")
		c.Status(http.StatusOK)
	})
	for _, origin := range []string{TauriWindowsOrigin} {
		t.Run(origin, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPost, "/api/assistant/chat", nil)
			request.Header.Set("Origin", origin)
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			exposed := map[string]bool{}
			for _, name := range strings.Split(response.Header().Get("Access-Control-Expose-Headers"), ",") {
				exposed[strings.ToLower(strings.TrimSpace(name))] = true
			}
			if response.Code != http.StatusOK || !exposed["x-vetra-turn-admission"] || !exposed["x-vetra-turn-id"] {
				t.Fatal("desktop browser cannot read the assistant admission receipt")
			}
			if response.Header().Get("Access-Control-Allow-Origin") != origin || response.Header().Get("X-vetra-Turn-Id") != "original-turn" {
				t.Fatal("desktop origin or original receipt was changed")
			}
		})
	}
}
