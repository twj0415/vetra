package handler

import (
	"errors"
	"log"
	"net/http"
	"strings"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistantturns"

	"github.com/gin-gonic/gin"
)

const internalErrorMessage = "系统处理失败，请稍后重试"

func ok(c *gin.Context, data any) {
	c.JSON(http.StatusOK, gin.H{"code": app.CodeOK, "data": data, "msg": "ok"})
}

// fail 只接受调用方已经确认可公开的错误；service 返回值统一交给 failService 投影。
func fail(c *gin.Context, status int, err error) {
	message := http.StatusText(status)
	if err != nil && strings.TrimSpace(err.Error()) != "" {
		message = err.Error()
	}
	writeFailure(c, status, status, app.ReasonForStatus(status), message)
}

func failService(c *gin.Context, err error) {
	var modelErr *app.ModelError
	if errors.As(err, &modelErr) && modelErr.AppError != nil && validErrorStatus(modelErr.Status) {
		writeAppError(c, modelErr.AppError)
		return
	}
	var appErr *app.AppError
	if errors.As(err, &appErr) && validErrorStatus(appErr.Status) {
		writeAppError(c, appErr)
		return
	}
	var turnErr *assistantturns.Error
	if errors.As(err, &turnErr) {
		status := http.StatusConflict
		message := "助手轮次状态发生变化，请重新读取当前对话"
		switch turnErr.Reason {
		case assistantturns.ReasonNotFound:
			status, message = http.StatusNotFound, "助手轮次或对话不存在，请重新打开当前对话"
		case assistantturns.ReasonIdentity, "invalid_permission_mode":
			status, message = http.StatusBadRequest, "助手请求范围无效，请重新打开当前对话"
		case assistantturns.ReasonIDCollision:
			message = "这条请求已使用不同内容提交，请先核对原回复"
		case assistantturns.ReasonCorruptFile, assistantturns.ReasonStore:
			status, message = http.StatusInternalServerError, "助手轮次记录无法读取，请保留输入并检查本地数据"
		case assistantturns.ReasonOwnership:
			status, message = http.StatusForbidden, "无法访问这条助手轮次记录"
		case assistantturns.ReasonNoChange, assistantturns.ReasonAlreadyUndone, assistantturns.ReasonCanvasChanged, assistantturns.ReasonNotOpen, assistantturns.ReasonUndone, assistantturns.ReasonContext:
		default:
			failInternal(c, http.StatusInternalServerError, err)
			return
		}
		logHandlerError(c, status, err)
		writeFailure(c, status, status, app.ErrorReason(turnErr.Reason), message)
		return
	}
	failInternal(c, http.StatusInternalServerError, err)
}

func writeAppError(c *gin.Context, appErr *app.AppError) {
	code := appErr.Code
	if code == 0 {
		code = appErr.Status
	}
	reason := appErr.Reason
	if reason == "" {
		reason = app.ReasonForStatus(appErr.Status)
	}
	message := strings.TrimSpace(appErr.Message)
	if message == "" {
		message = safeInternalErrorMessage(appErr.Status)
	}
	if appErr.Status >= http.StatusInternalServerError {
		diagnosticErr := appErr.Cause
		if diagnosticErr == nil {
			diagnosticErr = appErr
		}
		logHandlerError(c, appErr.Status, diagnosticErr)
	}
	writeFailure(c, appErr.Status, code, reason, message, appErr.Details)
}

// failInternal 保留真实 HTTP 状态，但绝不把未分类错误原文写入响应。
func failInternal(c *gin.Context, status int, err error) {
	if !validErrorStatus(status) {
		status = http.StatusInternalServerError
	}
	logHandlerError(c, status, err)
	writeFailure(c, status, status, app.ReasonForStatus(status), safeInternalErrorMessage(status))
}

func writeFailure(c *gin.Context, status int, code int, reason app.ErrorReason, message string, details ...map[string]any) {
	body := gin.H{"code": code, "data": nil, "msg": message}
	if len(details) > 0 && details[0] != nil {
		body["details"] = details[0]
	}
	if reason != "" {
		body["reason"] = reason
	}
	c.JSON(status, body)
}

func validErrorStatus(status int) bool {
	return status >= http.StatusBadRequest && status <= 599
}

func safeInternalErrorMessage(status int) string {
	switch status {
	case http.StatusBadGateway:
		return "上游服务暂时不可用，请稍后重试"
	case http.StatusServiceUnavailable:
		return "服务暂时不可用，请稍后重试"
	case http.StatusGatewayTimeout:
		return "上游服务响应超时，请稍后重试"
	default:
		return internalErrorMessage
	}
}

func logHandlerError(c *gin.Context, status int, err error) {
	if err == nil {
		return
	}
	method := ""
	route := ""
	if c != nil && c.Request != nil {
		method = c.Request.Method
		route = c.FullPath()
		if route == "" {
			route = "<unmatched>"
		}
	}
	// 普通访问日志会输出 Gin error；这里只记录错误类型，避免密钥或上游响应体进入日志。
	var turnErr *assistantturns.Error
	if errors.As(err, &turnErr) {
		log.Printf("handler request failed: method=%s route=%s status=%d error_type=%T reason=%q", method, route, status, err, turnErr.Reason)
		return
	}
	log.Printf("handler request failed: method=%s route=%s status=%d error_type=%T", method, route, status, err)
}
