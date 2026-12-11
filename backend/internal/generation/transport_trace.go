package generation

import (
	"net/http"
	"net/http/httptrace"
	"sync/atomic"
)

// Keep evidence for the whole Client.Do, including redirects and transport
// retries. A later TLS failure cannot prove that the original POST was not received.
type transportTrace struct {
	connected    atomic.Bool
	wroteRequest atomic.Bool
	gotResponse  atomic.Bool
	phase        atomic.Value
}

func (t *transportTrace) attach(req *http.Request) *http.Request {
	t.phase.Store("connect")
	trace := &httptrace.ClientTrace{
		TLSHandshakeStart: func() { t.phase.Store("tls") },
		GotConn: func(httptrace.GotConnInfo) {
			t.connected.Store(true)
			t.phase.Store("request")
		},
		WroteRequest: func(info httptrace.WroteRequestInfo) {
			if info.Err == nil {
				t.wroteRequest.Store(true)
				t.phase.Store("response_wait")
			}
		},
		GotFirstResponseByte: func() {
			t.gotResponse.Store(true)
			t.phase.Store("response")
		},
	}
	return req.WithContext(httptrace.WithClientTrace(req.Context(), trace))
}

func (t *transportTrace) result() (bool, string) {
	phase, _ := t.phase.Load().(string)
	return t.connected.Load(), phase
}

// requestCutOff reports a connection that ended before any hop finished
// writing the request or received a response byte. Only in-memory bodies make
// this proof: they cannot fail or close with an error after their last byte,
// so an unfinished write means the server never had the complete request.
func (t *transportTrace) requestCutOff(req *http.Request) bool {
	return req.GetBody != nil && t.connected.Load() && !t.wroteRequest.Load() && !t.gotResponse.Load()
}
