package localapp

import (
	"context"
	"errors"
	"fmt"
	"sync"
)

// WorkerHooks binds process-owned work without exposing the application's business methods.
type WorkerHooks struct {
	Start   func()
	Drain   func()
	Stop    func(context.Context) error
	Recover func()
}

// WorkerSession owns startup recovery and the worker drain boundary together.
// The caller serializes Start with process shutdown; Stop also works before Start.
type WorkerSession struct {
	hooks   WorkerHooks
	done    chan struct{}
	drain   sync.Once
	started bool
}

func NewWorkerSession(hooks WorkerHooks) (*WorkerSession, error) {
	if hooks.Start == nil || hooks.Drain == nil || hooks.Stop == nil || hooks.Recover == nil {
		return nil, errors.New("后台运行管理缺少必要回调")
	}
	return &WorkerSession{hooks: hooks}, nil
}

func (s *WorkerSession) Start() {
	if s.started {
		return
	}
	s.started = true
	s.hooks.Start()
	s.done = make(chan struct{})
	go func() {
		defer close(s.done)
		s.hooks.Recover()
	}()
}

func (s *WorkerSession) BeginDrain() { s.drain.Do(s.hooks.Drain) }

func (s *WorkerSession) Stop(ctx context.Context) error {
	s.BeginDrain()
	return errors.Join(s.hooks.Stop(ctx), s.WaitRecovery(ctx))
}

func (s *WorkerSession) WaitRecovery(ctx context.Context) error {
	if s.done == nil {
		return nil
	}
	select {
	case <-s.done:
		return nil
	default:
	}
	select {
	case <-s.done:
		return nil
	case <-ctx.Done():
		return fmt.Errorf("等待初始化任务退出：%w", ctx.Err())
	}
}
