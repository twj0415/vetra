package handler

import (
	"net/http"

	"infinite-canvas/backend/internal/app"

	"github.com/gin-gonic/gin"
)

// RegisterInspirationRoutes 暴露本地灵感作品库。作品只保存提示词、创作参数和
// 资源引用，图片字节仍走上传与资源读取接口。
func RegisterInspirationRoutes(r *gin.RouterGroup, svc *app.Service) {
	r.GET("/inspirations", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		inspirations, err := svc.ListInspirations(user.ID)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"inspirations": inspirations})
	})
	r.POST("/inspirations", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 512<<10)
		var req app.InspirationRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		item, err := svc.CreateInspiration(user.ID, req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"inspiration": item})
	})
	r.PUT("/inspirations/:id", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 512<<10)
		var req app.InspirationRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		item, err := svc.UpdateInspiration(user.ID, c.Param("id"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"inspiration": item})
	})
	r.DELETE("/inspirations/:id", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		id := c.Param("id")
		if err := svc.DeleteInspiration(user.ID, id); err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"id": id})
	})
}
