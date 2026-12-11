package handler

import (
	"encoding/json"
	"errors"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/contextcontract"
	"infinite-canvas/backend/internal/operations"
	"infinite-canvas/backend/internal/taskbinding"
	"io"
	"net/http"
	"os"
)

// failNativeSource 保留历史素材核对的真实失败类型。素材未就绪、内容变化或没有读取授权是 4xx，
// 宿主据此提示重新添加素材；failService 不认识这两类错误，会一律回 500，宿主就会误报成本机服务故障。
func failNativeSource(c *gin.Context, err error) {
	var bindErr *taskbinding.Error
	if errors.As(err, &bindErr) && bindErr.Status >= http.StatusBadRequest && bindErr.Status < http.StatusInternalServerError {
		reason := bindErr.Reason
		if reason == "" {
			reason = string(app.ReasonForStatus(bindErr.Status))
		}
		logHandlerError(c, bindErr.Status, err)
		writeFailure(c, bindErr.Status, bindErr.Status, app.ErrorReason(reason), bindErr.Message)
		return
	}
	var opErr *operations.Error
	if errors.As(err, &opErr) && opErr.Code != operations.CodeInternal {
		status := operations.HTTPStatus(opErr.Code)
		reason := opErr.Reason
		if reason == "" {
			reason = string(opErr.Code)
		}
		logHandlerError(c, status, err)
		writeFailure(c, status, status, app.ErrorReason(reason), opErr.Message)
		return
	}
	failService(c, err)
}

// writeAssistantRuntimeStateFailure 对未知或不属于当前用户的轮次一律回 403，不区分是否存在；
// 本机存储故障如实回 5xx。否则宿主会把读库失败当成授权失效或上下文变化展示给用户。
func writeAssistantRuntimeStateFailure(c *gin.Context, err error) {
	var turnErr *assistantturns.Error
	var appErr *app.AppError
	switch {
	case errors.As(err, &turnErr):
		if turnErr.Reason == assistantturns.ReasonStore || turnErr.Reason == assistantturns.ReasonCorruptFile {
			failService(c, err)
			return
		}
	case errors.As(err, &appErr):
		if appErr.Status >= http.StatusInternalServerError {
			failService(c, err)
			return
		}
	// 记录或旧轮次文件不存在都按未知轮次处理。
	case !errors.Is(err, gorm.ErrRecordNotFound) && !errors.Is(err, os.ErrNotExist):
		failService(c, err)
		return
	}
	fail(c, http.StatusForbidden, app.Forbidden("任务不可恢复"))
}

// Runtime lifecycle is a host capability, never a model-discoverable operation.
func registerAssistantRuntimeRoutes(r gin.IRouter, svc *app.Service) {
	r.POST("/assistant/runtime/turns/:turnId/request-log", func(c *gin.Context) {
		if !isLoopbackRequest(c.Request) || !isAssistantHostRequest(c, svc) {
			fail(c, http.StatusForbidden, app.Forbidden("仅内置助手宿主可以记录模型请求"))
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 512<<10)
		var input app.AssistantRequestLogInput
		decoder := json.NewDecoder(c.Request.Body)
		decoder.DisallowUnknownFields()
		if decoder.Decode(&input) != nil {
			failService(c, app.BadAuthRequest("模型请求日志参数无效"))
			return
		}
		if err := svc.RecordAssistantRequestLog(user.ID, c.Param("turnId"), input); err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"recorded": true})
	})
	handle := func(c *gin.Context) {
		if !isLoopbackRequest(c.Request) || !isAssistantHostRequest(c, svc) {
			fail(c, http.StatusForbidden, app.Forbidden("仅内置助手宿主可以恢复或结束任务"))
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		state, err := svc.AssistantTurnRuntimeState(user.ID, c.Param("turnId"))
		if err != nil {
			writeAssistantRuntimeStateFailure(c, err)
			return
		}
		if c.Request.Method == http.MethodPost {
			var body struct {
				Context *contextcontract.Result `json:"context"`
			}
			decoder := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 128<<10))
			decoder.DisallowUnknownFields()
			decodeErr := decoder.Decode(&body)
			if decodeErr != nil && decodeErr != io.EOF {
				failService(c, app.BadAuthRequest("任务完成参数无效"))
				return
			}
			if decodeErr == nil && decoder.Decode(new(any)) != io.EOF {
				failService(c, app.BadAuthRequest("任务完成参数无效"))
				return
			}
			if body.Context != nil {
				err = svc.CompleteAssistantGenerationContext(user.ID, state.TurnID, *body.Context)
			} else {
				err = svc.FinalizeAssistantTurn(state.TurnID)
			}
			if err != nil {
				failService(c, err)
				return
			}
			state.Open = false
		}
		ok(c, state)
	}

	r.POST("/assistant/runtime/turns/:turnId/bind-session", func(c *gin.Context) {
		if !isLoopbackRequest(c.Request) || !isAssistantHostRequest(c, svc) {
			fail(c, http.StatusForbidden, app.Forbidden("仅内置助手宿主可以绑定会话"))
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var body struct {
			SessionID     string                  `json:"sessionId"`
			Historical    bool                    `json:"historical"`
			CurrentTurnID string                  `json:"currentTurnId"`
			Source        *operations.MediaSource `json:"source"`
		}
		decoder := json.NewDecoder(io.LimitReader(c.Request.Body, 8192))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&body) != nil {
			fail(c, http.StatusBadRequest, app.BadAuthRequest("会话绑定参数无效"))
			return
		}
		if err := svc.BindAssistantDurableSession(user.ID, c.Param("turnId"), body.SessionID, body.Historical); err != nil {
			failService(c, err)
			return
		}
		if body.Source != nil {
			if err := svc.RegisterAssistantNativeSource(c.Request.Context(), user.ID, body.CurrentTurnID, c.Param("turnId"), body.SessionID, *body.Source); err != nil {
				failNativeSource(c, err)
				return
			}
		}
		ok(c, map[string]any{"bound": true})
	})
	r.POST("/assistant/runtime/turns/:turnId/native-rehydrate", func(c *gin.Context) {
		if !isLoopbackRequest(c.Request) || !isAssistantHostRequest(c, svc) {
			fail(c, http.StatusForbidden, app.Forbidden("仅内置助手宿主可以恢复历史素材"))
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var body struct {
			SessionID    string                 `json:"sessionId"`
			OriginTurnID string                 `json:"originTurnId"`
			Source       operations.MediaSource `json:"source"`
		}
		decoder := json.NewDecoder(io.LimitReader(c.Request.Body, 8192))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&body) != nil || body.Source.Version == "" || body.Source.ResourceID == "" {
			fail(c, http.StatusBadRequest, app.BadAuthRequest("历史素材参数无效"))
			return
		}
		result, err := svc.RevalidateAssistantNativeSource(c.Request.Context(), user.ID, c.Param("turnId"), body.OriginTurnID, body.SessionID, body.Source)
		if err != nil {
			failNativeSource(c, err)
			return
		}
		ok(c, result)
	})
	r.GET("/assistant/runtime/turns/:turnId", handle)
	r.POST("/assistant/runtime/turns/:turnId/complete", handle)
}
