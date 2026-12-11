package localapp

import (
	"context"
	"errors"
	"testing"
)

func TestWorkerSessionRequiresAllHooks(t *testing.T) {
	for _, field := range []string{"start", "drain", "stop", "recover"} {
		t.Run(field, func(t *testing.T) {
			hooks := WorkerHooks{Start: func() {}, Drain: func() {}, Stop: func(context.Context) error { return nil }, Recover: func() {}}
			switch field {
			case "start":
				hooks.Start = nil
			case "drain":
				hooks.Drain = nil
			case "stop":
				hooks.Stop = nil
			case "recover":
				hooks.Recover = nil
			}
			if _, err := NewWorkerSession(hooks); err == nil {
				t.Fatal("missing hook accepted")
			}
		})
	}
}

func TestWorkerSessionDrainsAndWaitsForRecovery(t *testing.T) {
	started, drained := 0, 0
	recovering, release, stopped := make(chan struct{}), make(chan struct{}), make(chan struct{})
	session, err := NewWorkerSession(WorkerHooks{
		Start: func() { started++ }, Drain: func() { drained++ },
		Stop:    func(context.Context) error { close(stopped); return nil },
		Recover: func() { close(recovering); <-release },
	})
	if err != nil {
		t.Fatal(err)
	}
	session.Start()
	session.Start()
	<-recovering
	session.BeginDrain()
	result := make(chan error, 1)
	go func() { result <- session.Stop(context.Background()) }()
	<-stopped
	select {
	case err := <-result:
		t.Fatalf("stopped before recovery finished: %v", err)
	default:
	}
	close(release)
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	if started != 1 || drained != 1 {
		t.Fatalf("starts=%d drains=%d", started, drained)
	}
}

func TestWorkerSessionPreservesStopAndRecoveryTimeoutErrors(t *testing.T) {
	release := make(chan struct{})
	defer close(release)
	workerErr := errors.New("worker stop failed")
	session, err := NewWorkerSession(WorkerHooks{
		Start: func() {}, Drain: func() {},
		Stop: func(context.Context) error { return workerErr }, Recover: func() { <-release },
	})
	if err != nil {
		t.Fatal(err)
	}
	session.Start()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err = session.Stop(ctx)
	if !errors.Is(err, workerErr) || !errors.Is(err, context.Canceled) {
		t.Fatalf("lost shutdown errors: %v", err)
	}
}

func TestWorkerSessionStopBeforeStart(t *testing.T) {
	drained, stopped := false, false
	session, err := NewWorkerSession(WorkerHooks{
		Start: func() { t.Error("unexpected start") }, Recover: func() { t.Error("unexpected recovery") },
		Drain: func() { drained = true }, Stop: func(context.Context) error { stopped = true; return nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := session.Stop(context.Background()); err != nil {
		t.Fatal(err)
	}
	if !drained || !stopped {
		t.Fatal("shutdown skipped before start")
	}
}
