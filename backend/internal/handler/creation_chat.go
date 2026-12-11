package handler

import (
	"github.com/gin-gonic/gin"
	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/creation"
	"net/http"
)

func registerCreationChatRoutes(r *gin.RouterGroup, svc *app.Service) {
	r.POST("/creation-conversations/:id/generation-requests/:requestId/resolve", func(c *gin.Context) {
		if !requireCreationWritePrincipal(c) {
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		value, err := svc.ResolveCreationChatGeneration(user.ID, c.Param("id"), c.Param("requestId"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, value)
	})
	r.GET("/creation-conversations/:id/generation-requests/:requestId", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		value, err := svc.CreationChatGenerationReceipt(user.ID, c.Param("id"), c.Param("requestId"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, value)
	})
	r.POST("/creation-conversations/:id/generate", func(c *gin.Context) {
		if !requireCreationWritePrincipal(c) {
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2<<20)
		var cmd creation.ChatGeneration
		if err = c.ShouldBindJSON(&cmd); err != nil {
			fail(c, http.StatusBadRequest, errInvalidJSON())
			return
		}
		value, err := svc.GenerateCreationChat(user.ID, c.Param("id"), cmd)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, value)
	})
	r.GET("/creation-conversations/:id/drafts", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		value, err := svc.CreationChatDrafts(user.ID, c.Param("id"), c.Query("beforeDraftId"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, value)
	})
	for _, action := range []string{"prepare", "confirm", "cancel"} {
		r.POST("/creation-drafts/:id/"+action, func(c *gin.Context) {
			if !requireCreationWritePrincipal(c) {
				return
			}
			user, err := currentUser(c, svc)
			if err != nil {
				failService(c, err)
				return
			}
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2<<20)
			var cmd creation.ChatApproval
			if err = c.ShouldBindJSON(&cmd); err != nil {
				fail(c, http.StatusBadRequest, errInvalidJSON())
				return
			}
			var value any
			if action == "prepare" {
				value, err = svc.PrepareCreationChat(user.ID, c.Param("id"), cmd)
			} else if action == "cancel" {
				value, err = svc.CancelCreationChat(user.ID, c.Param("id"), cmd.Revision)
			} else {
				value, err = svc.ConfirmCreationChat(user.ID, c.Param("id"), cmd)
			}
			if err != nil {
				failService(c, err)
				return
			}
			ok(c, value)
		})
	}
}
