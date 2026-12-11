package bootstrap

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	httptransport "infinite-canvas/backend/internal/transport/http"
)

func TestExportArtifactLifetimeAndAuthorization(t *testing.T) {
	staging := newExportArtifacts()
	defer staging.close()
	router := gin.New()
	router.POST("/stage", staging.upload)
	router.DELETE("/stage", staging.discard)
	protected := httptransport.RequireLaunchToken("test-token")(router)
	boundary := newDesktopHTTPBoundary(TauriWindowsOrigin, "127.0.0.1:4567", protected)
	request := func(method, origin, token, id, body string, size int64, want int) string {
		t.Helper()
		req := httptest.NewRequest(method, "http://127.0.0.1:4567/stage", strings.NewReader(body))
		req.RemoteAddr = "127.0.0.1:12345"
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		req.Header.Set(httptransport.LaunchTokenHeader, token)
		req.Header.Set("Content-Type", "application/octet-stream")
		req.Header.Set("X-Vetra-Export-Artifact", id)
		req.ContentLength = size
		w := httptest.NewRecorder()
		boundary.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("got HTTP %d, expected %d: %s", w.Code, want, w.Body)
		}
		if w.Code != http.StatusCreated {
			return ""
		}
		var res struct {
			Data struct {
				ID string `json:"artifactId"`
			}
		}
		if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil || len(res.Data.ID) != 32 {
			t.Fatalf("invalid receipt: %s", w.Body)
		}
		return res.Data.ID
	}
	request("POST", "", "test-token", "", "a", 1, http.StatusForbidden)
	request("POST", TauriWindowsOrigin, "old-token", "", "a", 1, http.StatusForbidden)
	request("POST", TauriWindowsOrigin, "test-token", "", "a", maxExportArtifactBytes+1, http.StatusBadRequest)
	request("POST", TauriWindowsOrigin, "test-token", "", "a", 2, http.StatusBadRequest)
	upload := func(body string, status int) string {
		return request("POST", TauriWindowsOrigin, "test-token", "", body, int64(len(body)), status)
	}
	id := upload("raw bytes", http.StatusCreated)
	other := upload("two", http.StatusCreated)
	upload("busy", http.StatusServiceUnavailable)
	item := staging.take(id)
	if item == nil || staging.take(id) != nil {
		t.Fatal("artifact is not single use")
	}
	defer staging.release(item.file)
	bytes, err := io.ReadAll(item.file)
	if err != nil || string(bytes) != "raw bytes" || item.size != int64(len(bytes)) {
		t.Fatalf("wrong bytes: %q, %v", bytes, err)
	}
	upload("still busy", http.StatusServiceUnavailable)
	request("DELETE", TauriWindowsOrigin, "test-token", other, "", 0, http.StatusOK)
	if staging.take(other) != nil {
		t.Fatal("discarded artifact remained usable")
	}
	staging.ttl = 5 * time.Millisecond
	upload("expires", http.StatusCreated)
	deadline := time.Now().Add(time.Second)
	for !staging.reserve() {
		if !time.Now().Before(deadline) {
			t.Fatal("expiry did not return slot")
		}
		time.Sleep(time.Millisecond)
	}
	staging.release(nil)
}

func TestExportArtifactDeleteOnClose(t *testing.T) {
	const id = "f9779efdd39e4449a99163c02a01686e"
	file, err := openExportArtifact(id)
	if err != nil {
		t.Fatal(err)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(file.Name()); !os.IsNotExist(err) {
		t.Fatalf("staging file still exists: %v", err)
	}
}
