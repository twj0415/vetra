package app

import (
	"context"
	"time"
)

// RequestGate binds only rate limiting. Method values keep the full Service
// method set out of interface reflection and the desktop linker graph.
type RequestGate struct {
	allow      func(context.Context, string, int, time.Duration) (bool, error)
	retryAfter func(context.Context, string, time.Duration) time.Duration
}

func (s *Service) RequestGate() *RequestGate {
	return &RequestGate{allow: s.AllowRequest, retryAfter: s.RequestRetryAfter}
}

func (g *RequestGate) AllowRequest(ctx context.Context, key string, limit int, window time.Duration) (bool, error) {
	return g.allow(ctx, key, limit, window)
}

func (g *RequestGate) RequestRetryAfter(ctx context.Context, key string, window time.Duration) time.Duration {
	return g.retryAfter(ctx, key, window)
}
