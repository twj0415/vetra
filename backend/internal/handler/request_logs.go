package handler

import (
	"net/http"
	"strconv"
	"time"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/model"

	"github.com/gin-gonic/gin"
)

type requestLogView struct {
	ID                   string    `json:"id"`
	TaskID               string    `json:"taskId,omitempty"`
	Capability           string    `json:"capability"`
	Origin               string    `json:"origin,omitempty"`
	Source               string    `json:"source,omitempty"`
	TurnID               string    `json:"turnId,omitempty"`
	SessionID            string    `json:"sessionId,omitempty"`
	Operation            string    `json:"operation,omitempty"`
	RequestKind          string    `json:"requestKind,omitempty"`
	APIFormat            string    `json:"apiFormat,omitempty"`
	Method               string    `json:"method,omitempty"`
	Path                 string    `json:"path,omitempty"`
	Model                string    `json:"model,omitempty"`
	ChannelID            string    `json:"channelId,omitempty"`
	Status               string    `json:"status"`
	StatusCode           int       `json:"statusCode,omitempty"`
	DurationMs           int64     `json:"durationMs"`
	ProviderStatus       string    `json:"providerStatus,omitempty"`
	ProviderRequestID    string    `json:"providerRequestId,omitempty"`
	RequestID            string    `json:"requestId,omitempty"`
	ErrorCode            string    `json:"errorCode,omitempty"`
	ProviderErrorCode    string    `json:"providerErrorCode,omitempty"`
	ProviderErrorMessage string    `json:"providerErrorMessage,omitempty"`
	ErrorReason          string    `json:"errorReason,omitempty"`
	ErrorAction          string    `json:"errorAction,omitempty"`
	Error                string    `json:"error,omitempty"`
	UpstreamURL          string    `json:"upstreamUrl,omitempty"`
	RequestContentType   string    `json:"requestContentType,omitempty"`
	RequestBody          string    `json:"requestBody,omitempty"`
	ResponseBody         string    `json:"responseBody,omitempty"`
	StartedAt            time.Time `json:"startedAt"`
	CreatedAt            time.Time `json:"createdAt"`
}

func RegisterRequestLogRoutes(r *gin.RouterGroup, svc *app.Service) {
	r.GET("/request-logs", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		page, err := queryPositiveInt(c, "page", 1, 1_000_000)
		if err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		limit, err := queryPositiveInt(c, "pageSize", 50, 100)
		if err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		keyword := c.Query("q")
		if len(keyword) > 200 {
			fail(c, http.StatusBadRequest, app.BadAuthRequest("搜索内容过长"))
			return
		}
		to := time.Now().UTC()
		from := to.Add(-30 * 24 * time.Hour)
		filter := app.RequestLogFilters{Capability: c.Query("capability"), Origin: c.Query("origin")}
		if !validRequestLogFilter(filter) {
			failService(c, app.BadAuthRequest("请求类型或来源无效"))
			return
		}
		items, total, err := svc.RequestLogs(user.ID, from, to, keyword, page, limit, filter)
		if err != nil {
			failService(c, err)
			return
		}
		views := make([]requestLogView, 0, len(items))
		for i := range items {
			views = append(views, projectRequestLog(items[i], false))
		}
		c.Header("Cache-Control", "private, no-store")
		ok(c, gin.H{"items": views, "total": total, "page": page, "pageSize": limit})
	})
	r.GET("/model-call-health", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		report, err := svc.ModelCallHealth(user.ID, time.Now())
		if err != nil {
			failService(c, err)
			return
		}
		c.Header("Cache-Control", "private, no-store")
		ok(c, report)
	})
	r.GET("/request-logs/:id", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		item, err := svc.RequestLog(user.ID, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		c.Header("Cache-Control", "private, no-store")
		ok(c, projectRequestLog(*item, true))
	})
	r.DELETE("/request-logs/:id", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		if err := svc.DeleteRequestLog(user.ID, c.Param("id")); err != nil {
			failService(c, err)
			return
		}
		c.Header("Cache-Control", "private, no-store")
		ok(c, gin.H{"deleted": true})
	})
	r.POST("/request-logs/batch-delete", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 32<<10)
		var req struct {
			IDs []string `json:"ids"`
		}
		if err := c.ShouldBindJSON(&req); err != nil {
			failService(c, app.BadAuthRequest("请选择需要删除的请求日志"))
			return
		}
		deleted, err := svc.DeleteRequestLogs(user.ID, req.IDs)
		if err != nil {
			failService(c, err)
			return
		}
		c.Header("Cache-Control", "private, no-store")
		ok(c, gin.H{"deleted": deleted})
	})
}

func projectRequestLog(item model.ApiCallLog, includePayload bool) requestLogView {
	view := requestLogView{
		ID: item.ID, TaskID: item.TaskID, Capability: item.Capability, Operation: item.Operation, RequestKind: item.RequestKind,
		Origin: item.Origin, Source: item.Source, TurnID: item.TurnID, SessionID: item.SessionID,
		APIFormat: item.APIFormat, Method: item.Method, Path: item.Path, Model: item.Model, ChannelID: item.ChannelID,
		Status: string(item.Status), StatusCode: item.StatusCode, DurationMs: item.DurationMs, ProviderStatus: item.ProviderStatus,
		ProviderRequestID: item.ProviderRequestID, RequestID: item.RequestID, ErrorCode: item.ErrorCode, Error: item.Error,
		UpstreamURL: item.UpstreamURL, RequestContentType: item.RequestContentType, StartedAt: item.StartedAt, CreatedAt: item.CreatedAt,
		ProviderErrorCode: item.ProviderErrorCode, ErrorReason: item.ErrorReason, ErrorAction: item.ErrorAction,
	}
	if includePayload {
		view.ProviderErrorMessage = item.ProviderErrorMessage
		view.RequestBody = item.RequestBody
		view.ResponseBody = item.ResponseBody
	}
	return view
}

func queryPositiveInt(c *gin.Context, key string, fallback, maxValue int) (int, error) {
	value := c.Query(key)
	if value == "" {
		return fallback, nil
	}
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed < 1 || parsed > maxValue {
		return 0, app.BadAuthRequest("分页参数无效")
	}
	return parsed, nil
}

func validRequestLogFilter(filter app.RequestLogFilters) bool {
	switch filter.Capability {
	case "", "text", "image", "video", "audio":
	default:
		return false
	}
	switch filter.Origin {
	case "", "canvas", "creation", "project", "test":
		return true
	default:
		return false
	}
}
