package textreplay

import (
	"context"
	"errors"
	"sync"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/platform"
)

type replayCache struct {
	once  sync.Once
	inner *platform.BoundedReadCache[replayCursor, *Result]
}

func (s *Service) initCache() {
	s.cache.once.Do(func() {
		s.cache.inner = platform.NewBoundedReadCache[replayCursor, *Result](cacheMaxEntries, cacheMaxBytes, cacheMaxLoads, CacheTTL)
	})
}

func (s *Service) ClearCache() {
	if s == nil {
		return
	}
	s.initCache()
	s.cache.inner.Clear()
}

// CachedRead is SSE display only. The key includes user, task, and cursor so
// reconnects do not inherit another client's already-consumed window. Source
// reads still check ownership. Callers receive a copy so they cannot mutate
// another connection's increments.
func (s *Service) CachedRead(ctx context.Context, userID, taskID string, after int64) (*Result, error) {
	if s == nil || s.store == nil {
		return nil, errors.New("text replay store is not initialized")
	}
	s.initCache()
	ctx, cancel := context.WithTimeout(ctx, cacheLoadTimeout)
	defer cancel()
	key := replayCursor{userID: userID, taskID: taskID, after: after}
	value, err := s.cache.inner.Get(ctx, key, func(ctx context.Context) (*Result, int, error) {
		value, err := readReplayWindow(s.store.WithContext(ctx), key)
		if err != nil {
			return nil, 0, err
		}
		return value, replayWindowBytes(value), nil
	})
	if errors.Is(err, platform.ErrReadCacheBusy) {
		return nil, &kernel.AppError{Status: 503, Code: 503, Message: "任务状态查询繁忙，请稍后重试", Retryable: true}
	}
	if err != nil {
		return nil, err
	}
	snapshot := *value
	snapshot.Deltas = append([]model.TaskTextDelta(nil), value.Deltas...)
	return &snapshot, nil
}

func replayWindowBytes(window *Result) int {
	bytes := 512 + len(window.TextDraft) + len(window.FinalText) + len(window.Error) + len(window.Stage)
	for _, delta := range window.Deltas {
		bytes += 256 + len(delta.Content) + len(delta.ID) + len(delta.UserID) + len(delta.TaskID)
	}
	return bytes
}
