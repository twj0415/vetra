package handler

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"infinite-canvas/backend/internal/creation"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
)

func TestCreationRequestStateReducesReceiptReads(t *testing.T) {
	detail := func(status string) *creation.Detail {
		return &creation.Detail{Run: creation.RunOutput{CreationRun: model.CreationRun{Status: status}}}
	}
	for _, tc := range []struct {
		detail *creation.Detail
		err    error
		want   string
	}{
		{nil, &kernel.AppError{Status: http.StatusNotFound, Code: http.StatusNotFound, Reason: creation.ReasonRequestPending, Message: "pending"}, "waiting"},
		{detail("draft"), nil, "draft"},
		{detail("submitted"), nil, "submitted"},
		{detail("cancelled"), nil, "cancelled"},
	} {
		got, err := creationRequestState(tc.detail, tc.err)
		if err != nil || got != tc.want {
			t.Fatalf("%v %v: got %q %v, want %q", tc.detail, tc.err, got, err, tc.want)
		}
	}
	// Only a pending request waits; a missing or foreign conversation, ownership
	// and storage failures are real failures.
	for _, cause := range []error{kernel.NotFound("missing conversation"), kernel.Forbidden("nope"), errors.New("storage down")} {
		if _, err := creationRequestState(nil, cause); err == nil {
			t.Fatalf("%v treated as waiting", cause)
		}
	}
}

func TestCreationEventCursorTakesTheLaterOfQueryAndHeader(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cursor := func(query, header string) (int64, error) {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodGet, "/events"+query, nil)
		if header != "" {
			c.Request.Header.Set("Last-Event-ID", header)
		}
		return creationEventCursor(c)
	}
	for _, tc := range []struct {
		query, header string
		want          int64
	}{{"", "", 0}, {"?after=7", "", 7}, {"", "3", 3}, {"?after=2", "5", 5}, {"?after=9", "4", 9}} {
		if got, err := cursor(tc.query, tc.header); err != nil || got != tc.want {
			t.Fatalf("%q %q: got %d %v", tc.query, tc.header, got, err)
		}
	}
	for _, query := range []string{"?after=-1", "?after=x"} {
		if _, err := cursor(query, ""); err == nil {
			t.Fatalf("%s accepted", query)
		}
	}
}

func TestCreationRequestStateRanksOnlyMoveForward(t *testing.T) {
	order := []string{"waiting", "draft", "submitted"}
	for index := 1; index < len(order); index++ {
		if creationRequestStateRank[order[index]] <= creationRequestStateRank[order[index-1]] {
			t.Fatalf("%s does not rank after %s", order[index], order[index-1])
		}
	}
	if creationRequestStateRank["cancelled"] <= creationRequestStateRank["draft"] {
		t.Fatal("cancelled must rank after draft")
	}
	if creationEventPollDelay(0) != creationEventPollInterval || creationEventPollDelay(creationEventBriskPollWindow) != creationEventSlowPollInterval {
		t.Fatal("poll delay does not back off after the brisk window")
	}
}
