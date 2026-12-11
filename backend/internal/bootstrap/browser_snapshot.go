package bootstrap

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"infinite-canvas/backend/internal/desktopstorage"
	httptransport "infinite-canvas/backend/internal/transport/http"
)

const browserSnapshotPath = "/desktop/browser-snapshot"

func (r *Runtime) registerBrowserSnapshot(api *gin.RouterGroup) {
	group := api.Group(browserSnapshotPath, func(c *gin.Context) {
		if !httptransport.NativeDesktopOrigin(c.Request) || !httptransport.DesktopAuthenticated(c.Request) ||
			!desktopTrust(r.launchToken, r.uiBootstrapToken)(c.Request) {
			c.AbortWithStatus(http.StatusForbidden)
			return
		}
		if !r.browserSnapshotMu.TryLock() {
			c.AbortWithStatus(http.StatusConflict)
			return
		}
		defer r.browserSnapshotMu.Unlock()
		c.Header("Cache-Control", "no-store")
		c.Next()
	})
	group.GET("", func(c *gin.Context) {
		pending, err := r.browserSnapshots.Pending()
		writeBrowserSnapshotResponse(c, pending, err)
	})
	group.GET("/chunks/:id/:digest", func(c *gin.Context) {
		data, err := r.browserSnapshots.ReadChunk(c.Param("id"), c.Param("digest"))
		if err != nil {
			writeBrowserSnapshotResponse(c, nil, err)
			return
		}
		c.Data(http.StatusOK, "application/octet-stream", data)
	})
	group.PUT("/receipt", func(c *gin.Context) {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2048)
		controller := http.NewResponseController(c.Writer)
		if controller.SetReadDeadline(time.Now().Add(10*time.Second)) == nil {
			defer controller.SetReadDeadline(time.Time{})
		}
		var commit struct {
			SnapshotID string `json:"snapshotId"`
			Collection string `json:"collection"`
			Checksum   string `json:"checksum"`
			Conflicts  int    `json:"conflicts"`
		}
		decoder := json.NewDecoder(c.Request.Body)
		if decoder.Decode(&commit) != nil || decoder.Decode(new(any)) != io.EOF {
			writeBrowserSnapshotResponse(c, nil, desktopstorage.ErrInvalidBrowserSnapshot)
			return
		}
		receipt, err := r.browserSnapshots.Commit(commit.SnapshotID, commit.Collection, commit.Checksum, commit.Conflicts)
		writeBrowserSnapshotResponse(c, receipt, err)
	})
}

func writeBrowserSnapshotResponse(c *gin.Context, data any, err error) {
	if err == nil {
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": data, "msg": ""})
		return
	}
	if errors.Is(err, desktopstorage.ErrInvalidBrowserSnapshot) {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"code": 422, "data": nil, "msg": "工作区快照无效", "reason": "desktop_snapshot_invalid"})
		return
	}
	c.JSON(http.StatusInternalServerError, gin.H{"code": 500, "data": nil, "msg": "工作区快照无法读取或提交", "reason": "desktop_snapshot_failed"})
}
