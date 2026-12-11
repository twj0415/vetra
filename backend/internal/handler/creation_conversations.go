package handler

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistantruntime"
	"infinite-canvas/backend/internal/conversation"
)

const creationConversationMaxBody = conversation.MaxDocumentBytes + (1 << 20)

func RegisterCreationConversationRoutes(r *gin.RouterGroup, svc *app.Service, conversations *conversation.Service, hosts ...*assistantruntime.Host) {
	var host *assistantruntime.Host
	if len(hosts) > 0 {
		host = hosts[0]
	}
	registerCreationConversationRoutes(r, svc, conversations, host)
}

func registerCreationConversationRoutes(r *gin.RouterGroup, svc *app.Service, conversations *conversation.Service, host *assistantruntime.Host) {
	r.POST("/creation-conversations", func(c *gin.Context) {
		if !requireCreationWritePrincipal(c) {
			return
		}
		if !conversationReady(conversations) {
			failConversation(c, conversation.ErrUnavailable())
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		record, err := conversations.CreateAssistant(user.ID)
		if err != nil {
			failConversation(c, err)
			return
		}
		ok(c, record)
	})
	r.PATCH("/creation-conversations/:id", func(c *gin.Context) {
		if !requireCreationWritePrincipal(c) {
			return
		}
		if !conversationReady(conversations) {
			failConversation(c, conversation.ErrUnavailable())
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var body struct {
			ExpectedRevision int64  `json:"expectedRevision"`
			Title            string `json:"title"`
		}
		decoder := json.NewDecoder(io.LimitReader(c.Request.Body, 4096))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&body) != nil {
			fail(c, http.StatusBadRequest, errInvalidJSON())
			return
		}
		record, err := conversations.RenameAssistant(user.ID, c.Param("id"), body.ExpectedRevision, body.Title)
		if err != nil {
			failConversation(c, err)
			return
		}
		ok(c, record)
	})
	r.GET("/creation-conversations", func(c *gin.Context) {
		if !conversationReady(conversations) {
			failConversation(c, conversation.ErrUnavailable())
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		result, listErr := conversations.List(user.ID)
		if listErr != nil {
			failConversation(c, listErr)
			return
		}
		ok(c, result)
	})
	r.GET("/creation-conversations/summary", func(c *gin.Context) {
		if !conversationReady(conversations) {
			failConversation(c, conversation.ErrUnavailable())
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		summary, summaryErr := conversations.Summary(user.ID)
		if summaryErr != nil {
			failConversation(c, summaryErr)
			return
		}
		ok(c, summary)
	})
	r.POST("/creation-conversations/:id/read", func(c *gin.Context) {
		if !requireCreationWritePrincipal(c) {
			return
		}
		if !conversationReady(conversations) {
			failConversation(c, conversation.ErrUnavailable())
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		record, markErr := conversations.MarkViewed(user.ID, c.Param("id"))
		if markErr != nil {
			failConversation(c, markErr)
			return
		}
		ok(c, record)
	})
	r.POST("/creation-conversations/:id/archive", func(c *gin.Context) {
		if !requireCreationWritePrincipal(c) {
			return
		}
		if !conversationReady(conversations) {
			failConversation(c, conversation.ErrUnavailable())
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		record, archiveErr := conversations.Archive(user.ID, c.Param("id"))
		if archiveErr != nil {
			failConversation(c, archiveErr)
			return
		}
		ok(c, record)
	})
	r.POST("/creation-conversations/:id/unarchive", func(c *gin.Context) {
		if !requireCreationWritePrincipal(c) {
			return
		}
		if !conversationReady(conversations) {
			failConversation(c, conversation.ErrUnavailable())
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		record, archiveErr := conversations.Unarchive(user.ID, c.Param("id"))
		if archiveErr != nil {
			failConversation(c, archiveErr)
			return
		}
		ok(c, record)
	})
	r.POST("/creation-conversations/import", func(c *gin.Context) {
		if !conversationReady(conversations) {
			failConversation(c, conversation.ErrUnavailable())
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		raw, readErr := readCreationConversationBody(c)
		if readErr != nil {
			fail(c, http.StatusBadRequest, readErr)
			return
		}
		var req struct {
			OperationID string          `json:"operationId"`
			Hash        string          `json:"hash"`
			Document    json.RawMessage `json:"document"`
		}
		if err := json.Unmarshal(raw, &req); err != nil {
			fail(c, http.StatusBadRequest, errInvalidJSON())
			return
		}
		result, importErr := conversations.Import(user.ID, req.OperationID, req.Hash, req.Document)
		if importErr != nil {
			failConversation(c, importErr)
			return
		}
		ok(c, result)
	})
	r.GET("/creation-conversations/:id", func(c *gin.Context) {
		if !conversationReady(conversations) {
			failConversation(c, conversation.ErrUnavailable())
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		result, getErr := conversations.Get(user.ID, c.Param("id"))
		if getErr != nil {
			failConversation(c, getErr)
			return
		}
		ok(c, result)
	})
	r.PUT("/creation-conversations/:id", func(c *gin.Context) {
		if !conversationReady(conversations) {
			failConversation(c, conversation.ErrUnavailable())
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		raw, readErr := readCreationConversationBody(c)
		if readErr != nil {
			fail(c, http.StatusBadRequest, readErr)
			return
		}
		var req struct {
			ExpectedRevision int64           `json:"expectedRevision"`
			Document         json.RawMessage `json:"document"`
		}
		if err := json.Unmarshal(raw, &req); err != nil {
			fail(c, http.StatusBadRequest, errInvalidJSON())
			return
		}
		result, putErr := conversations.Put(user.ID, c.Param("id"), req.ExpectedRevision, req.Document)
		if putErr != nil {
			failConversation(c, putErr)
			return
		}
		ok(c, result)
	})
	r.DELETE("/creation-conversations/:id", func(c *gin.Context) {
		if !conversationReady(conversations) {
			failConversation(c, conversation.ErrUnavailable())
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		expectedRevision, parseErr := strconv.ParseInt(strings.TrimSpace(c.Query("expectedRevision")), 10, 64)
		if strings.TrimSpace(c.Query("expectedRevision")) == "" {
			expectedRevision = 0
			parseErr = nil
		}
		if parseErr != nil {
			fail(c, http.StatusBadRequest, errors.New("对话版本无效"))
			return
		}
		result, deleteErr := conversations.Delete(user.ID, c.Param("id"), expectedRevision)
		if deleteErr != nil {
			failConversation(c, deleteErr)
			return
		}
		if host != nil && host.Running() && purgeCreationConversationFiles(c, host, result.ID) {
			if purged, markErr := conversations.MarkPurged(user.ID, result.ID); markErr == nil {
				result = purged
			}
		}
		ok(c, result)
	})
	r.GET("/assistant/runtime/creation-conversations/pending-purge", func(c *gin.Context) {
		if !isLoopbackRequest(c.Request) || !isAssistantHostRequest(c, svc) {
			fail(c, http.StatusForbidden, app.Forbidden("仅内置助手宿主可以读取待清理对话"))
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		ids, err := conversations.PendingPurges(user.ID)
		if err != nil {
			failConversation(c, err)
			return
		}
		ok(c, gin.H{"conversationIds": ids})
	})
	r.POST("/assistant/runtime/creation-conversations/:id/purged", func(c *gin.Context) {
		if !isLoopbackRequest(c.Request) || !isAssistantHostRequest(c, svc) {
			fail(c, http.StatusForbidden, app.Forbidden("仅内置助手宿主可以确认对话清理"))
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		if _, err := conversations.MarkPurged(user.ID, c.Param("id")); err != nil {
			failConversation(c, err)
			return
		}
		ok(c, gin.H{"purged": true})
	})
}

func purgeCreationConversationFiles(c *gin.Context, host *assistantruntime.Host, conversationID string) bool {
	request, err := host.NewChildRequest(c.Request.Context(), http.MethodPost, "/conversations/"+url.PathEscape(conversationID)+"/purge", nil)
	if err != nil {
		return false
	}
	response, err := (&http.Client{Timeout: 30 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}).Do(request)
	if err != nil {
		return false
	}
	defer response.Body.Close()
	return response.StatusCode >= 200 && response.StatusCode < 300
}

func conversationReady(conversations *conversation.Service) bool {
	return conversations != nil && conversations.Available()
}

func readCreationConversationBody(c *gin.Context) ([]byte, error) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, creationConversationMaxBody)
	raw, err := io.ReadAll(c.Request.Body)
	if err != nil {
		return nil, errors.New("请求体过大或无法读取")
	}
	return raw, nil
}

func errInvalidJSON() error {
	return errors.New("请求体无效")
}

func failConversation(c *gin.Context, err error) {
	var convErr *conversation.Error
	if errors.As(err, &convErr) {
		appErr := app.NewAppError(convErr.Status, convErr.Message)
		appErr.Reason = app.ErrorReason(convErr.Reason)
		failService(c, appErr)
		return
	}
	failService(c, err)
}
