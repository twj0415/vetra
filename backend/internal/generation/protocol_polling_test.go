package generation

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"testing"
	"time"
)

func TestDeclarativeImagePollingRecoversInterruptedConnection(t *testing.T) {
	policy := DeclarativeProtocolPollPolicy("image")
	policy.Sleep = func(context.Context, time.Duration) error { return nil }
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	attempts := 0
	result, err := RunVideoPollLoop(ctx, "original-request", policy, func(context.Context) (VideoPollOutcome, error) {
		attempts++
		if attempts == 1 {
			return VideoPollOutcome{}, &url.Error{Op: "Get", URL: "https://example.com/task", Err: io.ErrUnexpectedEOF}
		}
		return VideoPollOutcome{Done: true, Result: map[string]interface{}{"taskId": "original-request"}}, nil
	})
	if err != nil || attempts != 2 || result["taskId"] != "original-request" {
		t.Fatalf("poll recovery: result=%#v attempts=%d err=%v", result, attempts, err)
	}
}

func TestDeclarativeImagePollingPreservesTerminalErrors(t *testing.T) {
	for _, failure := range []error{
		HTTPError{StatusCode: http.StatusUnauthorized},
		HTTPError{StatusCode: http.StatusUnprocessableEntity},
		context.Canceled,
	} {
		policy := DeclarativeProtocolPollPolicy("image")
		policy.Sleep = func(context.Context, time.Duration) error { return nil }
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		attempts := 0
		_, err := RunVideoPollLoop(ctx, "original-request", policy, func(context.Context) (VideoPollOutcome, error) {
			attempts++
			return VideoPollOutcome{}, failure
		})
		cancel()
		if !errors.Is(err, failure) || attempts != 1 {
			t.Fatalf("terminal failure: attempts=%d err=%v want=%v", attempts, err, failure)
		}
	}
}
