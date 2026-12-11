package bootstrap

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

func TestNativeDesktopDrainCancelsReadsButDoesNotInterruptAdmittedWrites(t *testing.T) {
	const host = "127.0.0.1:12345"
	entered := make(chan struct{}, 2)
	writeContext := make(chan context.Context, 1)
	releaseWrite := make(chan struct{})
	release := sync.OnceFunc(func() { close(releaseWrite) })
	defer release()
	boundary := newDesktopHTTPBoundary("http://tauri.localhost", host, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		entered <- struct{}{}
		if r.Method == http.MethodGet {
			<-r.Context().Done()
		} else {
			writeContext <- r.Context()
			select {
			case <-releaseWrite:
			case <-r.Context().Done():
				w.WriteHeader(http.StatusConflict)
			}
		}
	}))
	defer boundary.drain()
	request := func(method string) int {
		r := httptest.NewRequest(method, "http://"+host+"/api/test", nil)
		r.RemoteAddr = "127.0.0.1:34567"
		w := httptest.NewRecorder()
		boundary.ServeHTTP(w, r)
		return w.Code
	}
	read, write := make(chan int, 1), make(chan int, 1)
	go func() { read <- request(http.MethodGet) }()
	go func() { write <- request(http.MethodPost) }()
	for range 2 {
		select {
		case <-entered:
		case <-time.After(time.Second):
			t.Fatal("in-flight handler not entered")
		}
	}
	boundary.drain()
	if code := request(http.MethodPost); code != http.StatusServiceUnavailable {
		t.Fatalf("write admission after drain = %d", code)
	}
	select {
	case <-read:
	case <-time.After(time.Second):
		t.Fatal("in-flight read was not canceled")
	}
	if err := (<-writeContext).Err(); err != nil {
		t.Fatalf("in-flight write context canceled: %v", err)
	}
	release()
	select {
	case code := <-write:
		if code != http.StatusOK {
			t.Fatalf("in-flight write did not complete: %d", code)
		}
	case <-time.After(time.Second):
		t.Fatal("in-flight write did not return")
	}
}
