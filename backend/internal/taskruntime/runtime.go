package taskruntime

import (
	"context"
	"errors"
	"log"
	"strings"
	"sync/atomic"
	"time"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
)

// Runtime 拥有任务领取循环、槽位/任务租约续期、有界并发、排空和已领取任务的执行窗口。
// 供应商协议与终态业务策略不进入本包。终态写入由执行适配器负责，运行时不会把 Applied 改成 true。
type Runtime struct {
	worker      WorkerHost
	repo        Repository
	coordinator Coordinator
	policy      Policy
	executor    Executor
	cancels     CancelRegistry
	logf        func(string, ...any)
	onExecError func(*model.Task, error)
	cfg         Config
	closed      atomic.Bool
	looping     atomic.Bool
}

// Deps 是运行时端口。Worker 必须是进程里那一个 platform.Worker，不能再造一套生命周期。
type Deps struct {
	Worker      WorkerHost
	Repository  Repository
	Coordinator Coordinator
	Policy      Policy
	Executor    Executor
	Cancels     CancelRegistry
	Logger      func(string, ...any)
	OnExecError func(*model.Task, error)
	Config      Config
}

func New(deps Deps) *Runtime {
	if deps.Logger == nil {
		deps.Logger = log.Printf
	}
	return &Runtime{
		worker:      deps.Worker,
		repo:        deps.Repository,
		coordinator: deps.Coordinator,
		policy:      deps.Policy,
		executor:    deps.Executor,
		cancels:     deps.Cancels,
		logf:        deps.Logger,
		onExecError: deps.OnExecError,
		cfg:         deps.Config.withDefaults(),
	}
}

func (c Config) withDefaults() Config {
	if c.SlotScope == "" {
		c.SlotScope = "workers"
	}
	if c.SlotTTL <= 0 {
		c.SlotTTL = time.Minute
	}
	if c.TaskLeaseTTL <= 0 {
		c.TaskLeaseTTL = 45 * time.Second
	}
	if c.ClaimTimeout <= 0 {
		c.ClaimTimeout = 5 * time.Second
	}
	if c.RenewInterval <= 0 {
		c.RenewInterval = 15 * time.Second
	}
	if c.DispatchInterval <= 0 {
		c.DispatchInterval = 2 * time.Second
	}
	if c.MaxSlots <= 0 {
		c.MaxSlots = 999
	}
	workerID := c.WorkerID
	if c.NewOwner == nil {
		c.NewOwner = func() string {
			id := kernel.NewID()
			if strings.TrimSpace(workerID) == "" {
				return id
			}
			return workerID + ":" + id
		}
	}
	return c
}

func (r *Runtime) slotLimit(concurrency int) int {
	if concurrency < 1 {
		return 0
	}
	if r.cfg.MaxSlots > 0 && concurrency > r.cfg.MaxSlots {
		return r.cfg.MaxSlots
	}
	return concurrency
}

// Start 启动共享 Worker 并挂上领取循环。重复调用是幂等的。
func (r *Runtime) Start() (context.Context, bool) {
	if r == nil || r.closed.Load() || r.worker == nil {
		return nil, false
	}
	ctx, started := r.worker.Start()
	if !started {
		return ctx, false
	}
	if !r.StartLoop() {
		return ctx, false
	}
	return ctx, true
}

// StartLoop 在调用方已经 Start 共享 Worker 之后挂上领取循环。
// 并发重复调用只启动一条循环；dispatchLoop 退出后（Stop 等待 wg 之后）可以再次启动。
func (r *Runtime) StartLoop() bool {
	if r == nil || r.closed.Load() || r.worker == nil {
		return false
	}
	if !r.looping.CompareAndSwap(false, true) {
		return false
	}
	if !r.worker.GoLoop(r.dispatchLoop) {
		r.looping.Store(false)
		return false
	}
	return true
}

// Close 禁止再领取或派发新任务。进行中的执行仍由共享 Worker.Stop 等待。
func (r *Runtime) Close() {
	if r == nil {
		return
	}
	r.closed.Store(true)
}

func (r *Runtime) Closed() bool {
	return r != nil && r.closed.Load()
}

// Dispatch 同步跑一轮领取。测试用它避免等待调度 tick。
func (r *Runtime) Dispatch(ctx context.Context) {
	if r == nil {
		return
	}
	r.dispatch(ctx, make(chan struct{}, r.cfg.MaxSlots))
}

// ProcessOne 领取并执行一条任务，不占用全局槽位。调用方取消会取消这次执行窗口。
// 生产领取循环把执行挂在 Background 上：BeginDrain 停发新任务并取消循环，
// 进行中的执行仍跑完，由 platform.Worker.Stop 先排空再有界等待。
func (r *Runtime) ProcessOne(ctx context.Context) Outcome {
	if r == nil || r.closed.Load() {
		return Outcome{Kind: KindFailed, Err: errors.New("任务运行时已关闭")}
	}
	if r.repo == nil {
		return Outcome{Kind: KindFailed, Err: errors.New("任务仓库未初始化")}
	}
	owner := r.cfg.NewOwner()
	task, err := r.repo.ClaimNext(ctx, owner, r.cfg.TaskLeaseTTL)
	if err != nil || task == nil {
		return Outcome{Err: err}
	}
	return r.runClaimed(ctx, task, nil)
}

func (r *Runtime) dispatchLoop(ctx context.Context) {
	defer r.looping.Store(false)
	slots := make(chan struct{}, r.cfg.MaxSlots)
	r.dispatch(ctx, slots)
	ticker := time.NewTicker(r.cfg.DispatchInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			r.dispatch(ctx, slots)
		}
	}
}

func (r *Runtime) dispatch(ctx context.Context, slots chan struct{}) {
	if r.closed.Load() || ctx.Err() != nil || r.worker == nil || r.worker.IsDraining() {
		return
	}
	if r.policy == nil {
		r.logf("task dispatch paused: stage=runtime_policy worker_id=%s error=%v", r.cfg.WorkerID, errors.New("调度策略未初始化"))
		return
	}
	concurrency, err := r.policy.WorkerConcurrency(ctx)
	if err != nil {
		r.logf("task dispatch paused: stage=runtime_policy worker_id=%s error=%v", r.cfg.WorkerID, err)
		return
	}
	concurrency = r.slotLimit(concurrency)
	if concurrency < 1 {
		return
	}
	for len(slots) < concurrency {
		if !r.dispatchNext(ctx, slots, concurrency) {
			return
		}
	}
}

func (r *Runtime) dispatchNext(ctx context.Context, slots chan struct{}, concurrency int) bool {
	if r.closed.Load() || ctx.Err() != nil || r.worker.IsDraining() {
		return false
	}
	if r.coordinator == nil {
		r.logf("task dispatch paused: stage=global_slot worker_id=%s error=%v", r.cfg.WorkerID, errors.New("运行时协调器未初始化"))
		return false
	}
	slot, acquired, err := r.coordinator.AcquireLease(ctx, r.cfg.SlotScope, concurrency, r.cfg.SlotTTL)
	if err != nil || !acquired {
		if err != nil {
			r.logf("task dispatch paused: stage=global_slot worker_id=%s error=%v", r.cfg.WorkerID, err)
		}
		return false
	}

	claimCtx, cancelClaim := context.WithTimeout(ctx, r.cfg.ClaimTimeout)
	task, err := r.repo.ClaimNext(claimCtx, slot.Token(), r.cfg.TaskLeaseTTL)
	cancelClaim()
	if err != nil || task == nil {
		slot.Release()
		if err != nil {
			r.logf("task dispatch paused: stage=claim worker_id=%s error=%v", r.cfg.WorkerID, err)
		}
		return false
	}

	if reserveSlot(ctx, slots) {
		// BeginDrain 取消领取循环。已接手的任务由共享 Worker 等待。
		if r.worker.GoTask(func() {
			defer slot.Release()
			defer func() { <-slots }()
			outcome := r.runClaimed(context.Background(), task, slot)
			if outcome.Err != nil && r.onExecError != nil {
				r.onExecError(task, outcome.Err)
			}
		}) {
			return true
		}
		<-slots
	}

	slot.Release()
	_ = r.repo.ReleaseLease(task.ID, task.LeaseOwner)
	return false
}

func reserveSlot(ctx context.Context, slots chan struct{}) bool {
	if ctx.Err() != nil {
		return false
	}
	select {
	case slots <- struct{}{}:
		if ctx.Err() != nil {
			<-slots
			return false
		}
		return true
	case <-ctx.Done():
		return false
	}
}

func (r *Runtime) runClaimed(parent context.Context, task *model.Task, slot SlotLease) Outcome {
	if r.closed.Load() {
		if r.repo != nil && task != nil {
			_ = r.repo.ReleaseLease(task.ID, task.LeaseOwner)
		}
		return Outcome{Kind: KindFailed, Err: errors.New("任务运行时已关闭")}
	}
	timeout := 15 * time.Minute
	if r.policy != nil {
		value, err := r.policy.ExecutionTimeout(context.Background(), task.Type)
		if err != nil {
			if r.repo != nil && task != nil {
				_ = r.repo.ReleaseLease(task.ID, task.LeaseOwner)
			}
			return Outcome{Kind: KindFailed, Err: err}
		}
		timeout = value
	}
	if parent == nil {
		parent = context.Background()
	}
	execution := newSession(parent, task, timeout)
	defer execution.cancel()
	if r.cancels != nil {
		r.cancels.Register(task.ID, execution.cancel)
		defer r.cancels.Unregister(task.ID)
	}
	stopRenewal := execution.startRenewal(r.cfg.RenewInterval, r.cfg.TaskLeaseTTL, r.repo, slot)
	defer stopRenewal()
	if r.executor == nil {
		return Outcome{Kind: KindFailed, Err: errors.New("任务执行器未初始化")}
	}
	return execution.classify(r.executor.Execute(execution))
}
