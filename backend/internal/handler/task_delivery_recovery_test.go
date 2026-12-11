package handler

import (
	"net/http"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/database"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
)

func TestTaskDeliveryRecoveryRequiresTrustedOwnerAndKeepsOriginalTask(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "delivery-recovery.db")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	connection, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = connection.Close() })
	if err = database.MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	service := app.NewLocal(repository.New(db), t.TempDir())
	t.Cleanup(func() { _ = service.Close() })
	owner, err := service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	seedRetryableFailedTask(t, db, owner.ID, "delivery-only")
	deps := defaultRuntimeDependencies(service)
	deps.DesktopTrust = func(r *http.Request) bool {
		return r.Header.Get("X-Desktop-Token") == "launch" && r.Header.Get("X-vetra-UI-Bootstrap") == "ui"
	}
	router := gin.New()
	router.Use(RuntimeDependenciesMiddleware(deps))
	RegisterTaskRoutes(router.Group("/api"), service, defaultRuntimeDependencies(service))
	path := "/api/tasks/delivery-only/recover-delivery"
	trusted := map[string]string{"X-Desktop-Token": "launch", "X-vetra-UI-Bootstrap": "ui"}
	for _, headers := range []map[string]string{nil, {"X-Desktop-Token": "launch"}, {"X-vetra-Client": "external", "X-Desktop-Token": "launch", "X-vetra-UI-Bootstrap": "ui"}} {
		result := creationAuthCall(t, router, http.MethodPost, path, headers, "{}")
		if result.Code != http.StatusForbidden {
			t.Fatalf("untrusted recovery: %d %s", result.Code, result.Body.String())
		}
	}
	if result := creationAuthCall(t, router, http.MethodPost, path, trusted, "{}"); result.Code != http.StatusBadRequest {
		t.Fatalf("unfinished recovery: %d %s", result.Code, result.Body.String())
	}
	if err := db.Model(&model.Task{}).Where("id = ?", "delivery-only").Updates(map[string]any{"status": model.TaskStatusSucceeded, "stage": "delivery_paused", "result_json": `{"images":[{"url":"https://example.invalid/result.png"}]}`}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.Task{}).Where("id = ?", "delivery-only").Update("user_id", "another-owner").Error; err != nil {
		t.Fatal(err)
	}
	if result := creationAuthCall(t, router, http.MethodPost, path, trusted, "{}"); result.Code != http.StatusNotFound {
		t.Fatalf("foreign recovery: %d %s", result.Code, result.Body.String())
	}
	if err := db.Model(&model.Task{}).Where("id = ?", "delivery-only").Update("user_id", owner.ID).Error; err != nil {
		t.Fatal(err)
	}
	result := creationAuthCall(t, router, http.MethodPost, path, trusted, "{}")
	if result.Code != http.StatusOK {
		t.Fatalf("trusted recovery: %d %s", result.Code, result.Body.String())
	}
	got := loadTask(t, db, "delivery-only")
	var count int64
	if err := db.Model(&model.Task{}).Count(&count).Error; err != nil {
		t.Fatal(err)
	}
	if got.Status != model.TaskStatusSucceeded || got.Stage != "正在取回结果" || got.RouteRun != 0 || count != 1 {
		t.Fatalf("recovery changed generation: task=%+v count=%d", got, count)
	}
}
