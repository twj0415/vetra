package bootstrap

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"infinite-canvas/backend/internal/referencestorage"
	httptransport "infinite-canvas/backend/internal/transport/http"
)

const referenceStoragePath = "/desktop/reference-storage"

func (r *Runtime) TryLockReferenceStorage() (func(), bool) {
	if !r.referenceStorageMu.TryLock() {
		return nil, false
	}
	return r.referenceStorageMu.Unlock, true
}

func (r *Runtime) registerReferenceStorage(api *gin.RouterGroup) {
	group := api.Group(referenceStoragePath, func(c *gin.Context) {
		if !httptransport.NativeDesktopOrigin(c.Request) || !httptransport.DesktopAuthenticated(c.Request) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"code": 403, "data": nil, "msg": "仅可在桌面工作区使用", "reason": "desktop_origin_required"})
			return
		}
		if c.Request.Method != http.MethodGet {
			release, ok := r.TryLockReferenceStorage()
			if !ok {
				c.AbortWithStatusJSON(http.StatusConflict, gin.H{"code": 409, "data": nil, "msg": "工作区正在迁移或上传，请稍后重试", "reason": "reference_storage_busy"})
				return
			}
			defer release()
			if c.Request.Context().Err() != nil {
				c.AbortWithStatus(http.StatusServiceUnavailable)
				return
			}
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 32<<10)
		c.Next()
	})
	group.GET("", func(c *gin.Context) {
		cfg, err := referencestorage.Load(r.cfg.DataDir)
		writeReferenceStorage(c, cfg.Public(), err)
	})
	group.PUT("", func(c *gin.Context) {
		input, ok := bindReferenceStorage[referencestorage.Config](c)
		if !ok {
			return
		}
		if c.Request.Context().Err() != nil {
			c.Status(http.StatusServiceUnavailable)
			return
		}
		cfg, err := referencestorage.Save(r.cfg.DataDir, *input)
		writeReferenceStorage(c, cfg, err)
	})
	group.POST("/test", func(c *gin.Context) {
		ctx, cancel := context.WithTimeout(c.Request.Context(), time.Minute)
		defer cancel()
		writeReferenceStorage(c, nil, referencestorage.CheckWorkspace(ctx, r.cfg.DataDir))
	})
	group.POST("/uploads", func(c *gin.Context) {
		input, ok := bindReferenceStorage[struct {
			IDs []string `json:"resourceIds"`
		}](c)
		if !ok {
			return
		}
		ctx, cancel := context.WithTimeout(c.Request.Context(), 10*time.Minute)
		defer cancel()
		links, err := referencestorage.UploadWorkspaceMedia(ctx, r.cfg.DataDir, input.IDs, r.CopyOwnedResourceTo)
		writeReferenceStorage(c, links, err)
	})
}

func bindReferenceStorage[T any](c *gin.Context) (*T, bool) {
	controller := http.NewResponseController(c.Writer)
	if controller.SetReadDeadline(time.Now().Add(10*time.Second)) == nil {
		defer controller.SetReadDeadline(time.Time{})
	}
	decoder := json.NewDecoder(c.Request.Body)
	var input *T
	if err := decoder.Decode(&input); err != nil || input == nil || decoder.Decode(new(any)) != io.EOF {
		c.JSON(http.StatusBadRequest, gin.H{"code": 400, "data": nil, "msg": "参考素材存储请求无效", "reason": "reference_storage_invalid"})
		return nil, false
	}
	return input, true
}

func writeReferenceStorage(c *gin.Context, data any, err error) {
	if err != nil {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"code": 422, "data": nil, "msg": err.Error(), "reason": "reference_storage_failed"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": data, "msg": ""})
}
