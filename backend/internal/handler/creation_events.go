package handler

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/creation"
	"infinite-canvas/backend/internal/kernel"
)

// Every read takes the storage lock. Poll briskly while a fresh request is
// usually decided, then back off for long model preparations.
const (
	creationEventPollInterval     = 750 * time.Millisecond
	creationEventSlowPollInterval = 2 * time.Second
	creationEventBriskPollWindow  = 15 * time.Second
)

func creationEventPollDelay(elapsed time.Duration) time.Duration {
	if elapsed < creationEventBriskPollWindow {
		return creationEventPollInterval
	}
	return creationEventSlowPollInterval
}

// States only move forward (waiting → draft → submitted or cancelled), so each
// has a fixed rank that doubles as the SSE id. A reconnect with Last-Event-ID
// (or ?after=) therefore receives only a state newer than the one it saw,
// instead of the current state again under a new id.
var creationRequestStateRank = map[string]int64{"waiting": 1, "draft": 2, "submitted": 3, "cancelled": 4}

// creationRequestEvent is one observed state of a generation request; Sequence
// is the state's rank.
type creationRequestEvent struct {
	Sequence int64            `json:"sequence"`
	State    string           `json:"state"`
	Detail   *creation.Detail `json:"detail,omitempty"`
}

// creationRequestState reduces a receipt read to the states the page acts on.
// "waiting" means the owned conversation has no run for this request yet:
// preparation is still running or Go has not submitted. A missing or foreign
// conversation stays an error. "submitted" and "cancelled" are terminal for
// this stream; tasks keep their own progress feed.
func creationRequestState(detail *creation.Detail, err error) (string, error) {
	var appErr *kernel.AppError
	if err != nil {
		if errors.As(err, &appErr) && appErr.Reason == creation.ReasonRequestPending {
			return "waiting", nil
		}
		return "", err
	}
	switch detail.Run.Status {
	case "submitted":
		return "submitted", nil
	case "cancelled":
		return "cancelled", nil
	}
	return "draft", nil
}

func registerCreationEventRoutes(r *gin.RouterGroup, svc *app.Service) {
	r.GET("/creation-conversations/:id/generation-requests/:requestId/events", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		after, err := creationEventCursor(c)
		if err != nil {
			fail(c, http.StatusBadRequest, app.BadAuthRequest(err.Error()))
			return
		}
		read := func() (string, *creation.Detail, error) {
			detail, readErr := svc.CreationChatGenerationReceipt(user.ID, c.Param("id"), c.Param("requestId"))
			state, stateErr := creationRequestState(detail, readErr)
			if stateErr != nil {
				return "", nil, stateErr
			}
			if readErr != nil {
				detail = nil
			}
			return state, detail, nil
		}
		// The first read authorizes ownership before any stream bytes are sent.
		state, detail, err := read()
		if err != nil {
			failService(c, err)
			return
		}
		c.Header("Content-Type", "text/event-stream; charset=utf-8")
		c.Header("Cache-Control", "no-cache, no-transform")
		c.Header("Connection", "keep-alive")
		c.Header("X-Accel-Buffering", "no")
		c.Status(http.StatusOK)
		if _, err := fmt.Fprint(c.Writer, ": connected\n\n"); err != nil {
			return
		}
		c.Writer.Flush()
		sequence := after
		emit := func(state string, detail *creation.Detail) bool {
			rank := creationRequestStateRank[state]
			if rank <= sequence {
				return state != "submitted" && state != "cancelled"
			}
			sequence = rank
			raw, marshalErr := json.Marshal(creationRequestEvent{Sequence: sequence, State: state, Detail: detail})
			if marshalErr != nil {
				return false
			}
			if _, writeErr := fmt.Fprintf(c.Writer, "id: %d\nevent: state\ndata: %s\n\n", sequence, raw); writeErr != nil {
				return false
			}
			c.Writer.Flush()
			return state != "submitted" && state != "cancelled"
		}
		if !emit(state, detail) {
			return
		}
		started := time.Now()
		poll := time.NewTimer(creationEventPollDelay(0))
		heartbeat := time.NewTicker(15 * time.Second)
		defer poll.Stop()
		defer heartbeat.Stop()
		for {
			select {
			case <-c.Request.Context().Done():
				return
			case <-heartbeat.C:
				if _, err := fmt.Fprint(c.Writer, ": heartbeat\n\n"); err != nil {
					return
				}
				c.Writer.Flush()
			case <-poll.C:
				poll.Reset(creationEventPollDelay(time.Since(started)))
				state, detail, err := read()
				if err != nil {
					_, _ = fmt.Fprint(c.Writer, "event: error\ndata: {\"message\":\"生成请求状态暂时无法读取\"}\n\n")
					c.Writer.Flush()
					return
				}
				if !emit(state, detail) {
					return
				}
			}
		}
	})
}

func creationEventCursor(c *gin.Context) (int64, error) {
	var cursor int64
	for _, raw := range []string{c.Query("after"), c.GetHeader("Last-Event-ID")} {
		if raw == "" {
			continue
		}
		value, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || value < 0 {
			return 0, errors.New("after 或 Last-Event-ID 必须是非负整数")
		}
		if value > cursor {
			cursor = value
		}
	}
	return cursor, nil
}
