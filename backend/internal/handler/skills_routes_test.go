package handler

import (
	"testing"

	"github.com/gin-gonic/gin"
	"infinite-canvas/backend/internal/app"
)

func TestSkillRoutesOnlyExposeLocalLibrary(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, register := range []func(*gin.RouterGroup, *app.Service){RegisterSkillRoutes, RegisterDesktopSkillRoutes} {
		router := gin.New()
		register(router.Group("/api"), &app.Service{})
		wanted := map[string]bool{
			"GET /api/skills/favorites":         false,
			"PUT /api/skills/:id/favorite":      false,
			"POST /api/skills/favorites/import": false,
			"GET /api/skills":                   false,
			"GET /api/skills/available":         false,
			"POST /api/skills":                  false,
			"POST /api/skills/install":          false,
			"POST /api/skills/install/github":   false,
			"POST /api/skills/:id/sync":         false,
			"PUT /api/skills/:id":               false,
			"DELETE /api/skills/:id":            false,
			"GET /api/skills/:id/files":         false,
			"GET /api/skills/:id/file":          false,
		}
		for _, route := range router.Routes() {
			key := route.Method + " " + route.Path
			if _, exists := wanted[key]; exists {
				wanted[key] = true
			}
			switch key {
			case "GET /api/skills/added", "POST /api/skills/:id/add", "POST /api/skills/:id/like":
				t.Fatalf("retired skill route remains: %s", key)
			}
		}
		for key, found := range wanted {
			if !found {
				t.Errorf("local skill route missing: %s", key)
			}
		}
	}
}
