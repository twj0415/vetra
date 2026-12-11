package bootstrap

import (
	"crypto/rand"
	"encoding/hex"
	"io"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	httptransport "infinite-canvas/backend/internal/transport/http"
)

const maxExportArtifactBytes = 1 << 30
const maxExportArtifacts = 2

type exportArtifact struct {
	file    *os.File
	size    int64
	timer   *time.Timer
	expires time.Time
}

// A registry belongs to one sidecar and workspace; neither IDs nor files survive its epoch.
type exportArtifacts struct {
	mu     sync.Mutex
	ready  map[string]*exportArtifact
	inUse  int
	closed bool
	ttl    time.Duration
}

func newExportArtifacts() *exportArtifacts {
	return &exportArtifacts{ready: make(map[string]*exportArtifact), ttl: 10 * time.Minute}
}

func (s *exportArtifacts) reserve() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.inUse >= maxExportArtifacts {
		return false
	}
	s.inUse++
	return true
}

func (s *exportArtifacts) release(file *os.File) {
	if file != nil {
		_ = file.Close()
	}
	s.mu.Lock()
	s.inUse--
	s.mu.Unlock()
}

func (s *exportArtifacts) publish(id string, file *os.File, size int64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return false
	}
	artifact := &exportArtifact{file: file, size: size, expires: time.Now().Add(s.ttl)}
	artifact.timer = time.AfterFunc(s.ttl, func() { s.drop(id) })
	s.ready[id] = artifact
	return true
}

func (s *exportArtifacts) detach(id string) *exportArtifact {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	artifact := s.ready[id]
	if artifact != nil {
		delete(s.ready, id)
		artifact.timer.Stop()
	}
	return artifact
}

func (s *exportArtifacts) take(id string) *exportArtifact {
	artifact := s.detach(id)
	if artifact != nil && !time.Now().Before(artifact.expires) {
		s.release(artifact.file)
		return nil
	}
	return artifact
}

func (s *exportArtifacts) drop(id string) {
	if artifact := s.detach(id); artifact != nil {
		s.release(artifact.file)
	}
}

func (s *exportArtifacts) close() error {
	s.mu.Lock()
	s.closed = true
	ready := s.ready
	s.ready = nil
	s.mu.Unlock()
	for _, artifact := range ready {
		artifact.timer.Stop()
		s.release(artifact.file)
	}
	return nil
}

func exportArtifactError(c *gin.Context, status int, reason string) {
	c.JSON(status, gin.H{"code": status, "data": nil, "msg": "无法暂存导出文件", "reason": reason})
}

func authorizeExportArtifact(c *gin.Context) bool {
	if httptransport.NativeDesktopOrigin(c.Request) && httptransport.DesktopAuthenticated(c.Request) {
		return true
	}
	exportArtifactError(c, http.StatusForbidden, "desktop_origin_required")
	return false
}

func (s *exportArtifacts) upload(c *gin.Context) {
	if !authorizeExportArtifact(c) {
		return
	}
	size := c.Request.ContentLength
	if size < 0 || size > maxExportArtifactBytes || c.GetHeader("Content-Type") != "application/octet-stream" {
		exportArtifactError(c, http.StatusBadRequest, "invalid_export_artifact")
		return
	}
	if !s.reserve() {
		exportArtifactError(c, http.StatusServiceUnavailable, "export_staging_busy")
		return
	}
	var file *os.File
	published := false
	defer func() {
		if !published {
			s.release(file)
		}
	}()
	var nonce [16]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		exportArtifactError(c, http.StatusInternalServerError, "export_staging_failed")
		return
	}
	id := hex.EncodeToString(nonce[:])
	file, err := openExportArtifact(id)
	if err != nil {
		exportArtifactError(c, http.StatusInternalServerError, string(exportArtifactWriteError(err)))
		return
	}
	controller := http.NewResponseController(c.Writer)
	if err := controller.SetReadDeadline(time.Now().Add(3 * time.Minute)); err == nil {
		defer func() { _ = controller.SetReadDeadline(time.Time{}) }()
	}
	body := http.MaxBytesReader(c.Writer, c.Request.Body, maxExportArtifactBytes)
	buf := make([]byte, 64<<10)
	written, err := io.CopyBuffer(struct{ io.Writer }{file}, body, buf)
	if err != nil {
		exportArtifactError(c, http.StatusBadRequest, string(exportArtifactWriteError(err)))
		return
	}
	if written != size || c.Request.Context().Err() != nil {
		exportArtifactError(c, http.StatusBadRequest, "export_staging_interrupted")
		return
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		exportArtifactError(c, http.StatusInternalServerError, "export_staging_failed")
		return
	}
	published = s.publish(id, file, size)
	if !published {
		exportArtifactError(c, http.StatusServiceUnavailable, "export_staging_busy")
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusCreated, gin.H{"code": 0, "data": gin.H{"artifactId": id}, "msg": ""})
}

func (s *exportArtifacts) discard(c *gin.Context) {
	if !authorizeExportArtifact(c) {
		return
	}
	s.drop(c.GetHeader("X-Vetra-Export-Artifact"))
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": nil, "msg": ""})
}
