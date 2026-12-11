package taskruntime

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"infinite-canvas/backend/internal/model"
)

type session struct {
	ctx          context.Context
	cancel       context.CancelFunc
	task         *model.Task
	mu           sync.RWMutex
	leaseFailure error
}

func newSession(parent context.Context, task *model.Task, timeout time.Duration) *session {
	ctx, cancel := context.WithTimeout(parent, timeout)
	return &session{ctx: ctx, cancel: cancel, task: task}
}

func (s *session) Context() context.Context { return s.ctx }

func (s *session) Task() *model.Task { return s.task }

func (s *session) Lost() bool { return s.LostErr() != nil }

func (s *session) LostErr() error {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.leaseFailure
}

func (s *session) startRenewal(interval, ttl time.Duration, repo Repository, slot SlotLease) func() {
	stop := make(chan struct{})
	done := make(chan struct{})
	taskID, owner := s.task.ID, s.task.LeaseOwner
	go func() {
		defer close(done)
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-s.ctx.Done():
				return
			case <-ticker.C:
				ctx, cancel := context.WithTimeout(s.ctx, 5*time.Second)
				err := renewClaim(ctx, repo, slot, taskID, owner, ttl)
				cancel()
				if err != nil {
					s.loseLease(err)
					return
				}
			}
		}
	}()
	return func() {
		close(stop)
		<-done
	}
}

func renewClaim(ctx context.Context, repo Repository, slot SlotLease, taskID, owner string, ttl time.Duration) error {
	if slot != nil {
		if err := slot.Renew(ctx); err != nil {
			return err
		}
	}
	if repo != nil {
		return repo.RenewLease(ctx, taskID, owner, ttl)
	}
	return nil
}

func (s *session) loseLease(err error) {
	if !errors.Is(err, ErrLeaseLost) {
		err = fmt.Errorf("%w: %s", ErrLeaseLost, err.Error())
	}
	s.mu.Lock()
	s.leaseFailure = err
	s.mu.Unlock()
	s.cancel()
}

func (s *session) classify(outcome Outcome) Outcome {
	if outcome.Applied || outcome.Kind != KindCompleted {
		return outcome
	}
	if lost := s.LostErr(); lost != nil {
		kind := KindLeaseLost
		if outcome.ProviderAccepted {
			kind = KindUncertain
		}
		return Outcome{Kind: kind, Err: fmt.Errorf("任务租约失效，停止保存上游结果：%w", lost), ProviderAccepted: outcome.ProviderAccepted}
	}
	return outcome
}
