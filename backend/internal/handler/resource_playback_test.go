package handler

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/database"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
	httptransport "infinite-canvas/backend/internal/transport/http"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestPlaybackMissingCopyDoesNotReturnStaleVariant304(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dataDir := t.TempDir()
	db, err := gorm.Open(sqlite.Open(filepath.Join(dataDir, "test.db")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	closeTestDatabase(t, db)
	if err := database.MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	svc := app.NewLocal(repository.New(db), dataDir)
	owner, err := svc.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	resource := model.Resource{ID: "video", UserID: owner.ID, Kind: "video", MimeType: "video/mp4", Provider: "local", Status: model.ResourceStatusReady,
		ObjectKey: "video.mp4", PlaybackStatus: model.PlaybackStatusReady, PlaybackObjectKey: "video.mp4"}
	if err := db.Create(&resource).Error; err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dataDir, "resources"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataDir, "resources", "video.mp4"), []byte("original-video"), 0644); err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	RegisterUserDataRoutes(router.Group("/api"), svc)
	request := httptest.NewRequest(http.MethodGet, "/api/resources/video/file?variant=playback&proxy=1", nil)
	request.Header.Set("If-None-Match", playbackResponseETag(resourceResponseETag(&resource)))
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	if response.Code != http.StatusOK || response.Body.String() != "original-video" {
		t.Fatalf("missing playback response = %d %s", response.Code, response.Body.String())
	}
	if response.Header().Get("ETag") != resourceResponseETag(&resource) {
		t.Fatal("fallback retained playback ETag")
	}
	if err := os.MkdirAll(filepath.Join(dataDir, "playback"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataDir, "playback", "video.mp4"), []byte("playback-video"), 0644); err != nil {
		t.Fatal(err)
	}
	request = httptest.NewRequest(http.MethodGet, "/api/resources/video/file?variant=playback&proxy=1", nil)
	request.Header.Set("If-None-Match", playbackResponseETag(resourceResponseETag(&resource)))
	response = httptest.NewRecorder()
	router.ServeHTTP(response, request)
	if response.Code != http.StatusNotModified {
		t.Fatalf("existing playback response = %d", response.Code)
	}
	request = httptest.NewRequest(http.MethodGet, "/api/resources/video/file?variant=playback&proxy=1", nil)
	request.Header.Set("Range", "bytes=0-7")
	request.Header.Set("If-Range", playbackResponseETag(resourceResponseETag(&resource)))
	response = httptest.NewRecorder()
	router.ServeHTTP(response, request)
	if response.Code != http.StatusPartialContent || response.Body.String() != "playback" {
		t.Fatalf("playback range = %d %s", response.Code, response.Body.String())
	}
	desktop := gin.New()
	RegisterDesktopUserDataRoutes(desktop.Group("/api"), svc, svc.ResourceService())
	const path = "/api/resources/video/playback-stream"
	call := func(method, target, token, byteRange, validator string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, target, nil)
		r.Header.Set(httptransport.LaunchTokenHeader, token)
		if byteRange != "" {
			r.Header.Set("Range", byteRange)
		}
		if validator != "" {
			r.Header.Set("If-Range", validator)
		}
		w := httptest.NewRecorder()
		httptransport.RequireLaunchToken("fixture")(desktop).ServeHTTP(w, r)
		return w
	}
	if w := call("GET", path, "", "bytes=0-7", ""); w.Code != 403 {
		t.Fatalf("missing auth: %d", w.Code)
	}
	if w := call("HEAD", path, "fixture", "", ""); w.Code != 200 || w.Body.Len() != 0 || w.Header().Get("Content-Length") != "14" || w.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("invalid HEAD: %d %v %q", w.Code, w.Header(), w.Body.String())
	}
	if w := call("GET", path, "fixture", "bytes=0-7", resourceResponseETag(&resource)); w.Code != 206 || w.Body.String() != "original" || w.Header().Get("Content-Range") != "bytes 0-7/14" {
		t.Fatalf("invalid original range: %d %v %q", w.Code, w.Header(), w.Body.String())
	}
	if w := call("GET", path+"?variant=playback", "fixture", "bytes=0-7", `"stale"`); w.Code != 200 || w.Body.String() != "playback-video" {
		t.Fatalf("invalid If-Range fallback: %d %q", w.Code, w.Body.String())
	}
	if w := call("GET", path, "fixture", "bytes=900-999", ""); w.Code != 416 {
		t.Fatalf("invalid unsatisfiable range: %d", w.Code)
	}
	if w := call("GET", path, "fixture", "bytes=0-1,3-4", ""); w.Code != 400 {
		t.Fatalf("invalid multiple ranges: %d", w.Code)
	}
	t.Run("desktop stream slots recover after client cancellation", func(t *testing.T) {
		const size = 32 << 20
		if err := os.Truncate(filepath.Join(dataDir, "resources", "video.mp4"), size); err != nil {
			t.Fatal(err)
		}
		assertDesktopMediaSlots(t, httptransport.RequireLaunchToken("fixture")(desktop), path)
	})
}

func assertDesktopMediaSlots(t *testing.T, handler http.Handler, path string) {
	t.Helper()
	server := httptest.NewServer(handler)
	defer server.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	client := server.Client()
	client.Timeout = 15 * time.Second
	request := func(ctx context.Context, byteRange string) *http.Response {
		t.Helper()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+path, nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set(httptransport.LaunchTokenHeader, "fixture")
		req.Header.Set("Range", byteRange)
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return res
	}
	const slots = 16
	var stopFirst context.CancelFunc
	for i := 0; i < slots; i++ {
		playback, stopPlayback := context.WithCancel(ctx)
		defer stopPlayback()
		if i == 0 {
			stopFirst = stopPlayback
		}
		// Hold each response open without draining its body so it applies socket backpressure.
		res := request(playback, "bytes=0-")
		defer res.Body.Close()
		if res.StatusCode != http.StatusPartialContent {
			t.Fatalf("active stream %d returned %d", i+1, res.StatusCode)
		}
	}
	probe := func(want int) bool {
		t.Helper()
		res := request(ctx, "bytes=0-7")
		defer res.Body.Close()
		if res.StatusCode == http.StatusPartialContent {
			body, err := io.ReadAll(res.Body)
			if err != nil || string(body) != "original" {
				t.Fatalf("admitted slot returned %q, %v", body, err)
			}
		} else if res.StatusCode != http.StatusServiceUnavailable {
			t.Fatalf("unexpected probe status %d", res.StatusCode)
		}
		return res.StatusCode == want
	}
	if !probe(http.StatusServiceUnavailable) {
		t.Fatal("a seventeenth stream was admitted under backpressure")
	}
	stopFirst()
	for range 50 {
		if probe(http.StatusPartialContent) {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("cancelling a client did not free its playback slot")
}
