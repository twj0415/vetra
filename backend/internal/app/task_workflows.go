package app

import (
	"context"

	"infinite-canvas/backend/internal/editing"
	"infinite-canvas/backend/internal/model"
)

// TaskWorkflows binds cross-domain operations that are not task repository APIs.
// Authorization and execution remain with their existing domain implementations.
type TaskWorkflows struct {
	recoverDelivery func(string, string) (*model.Task, error)
	queryProvider   func(context.Context, string, string) (*ProviderTaskQueryResult, error)
	compilePlan     func(string, TimelineRenderPlanRequest) (*editing.Plan, error)
}

func (s *Service) TaskWorkflows() *TaskWorkflows {
	return &TaskWorkflows{
		recoverDelivery: s.RecoverTaskDelivery,
		queryProvider:   s.QueryFailedProviderTask,
		compilePlan:     s.CompileTimelineRenderPlan,
	}
}

func (w *TaskWorkflows) RecoverTaskDelivery(userID, taskID string) (*model.Task, error) {
	return w.recoverDelivery(userID, taskID)
}

func (w *TaskWorkflows) QueryFailedProviderTask(ctx context.Context, userID, taskID string) (*ProviderTaskQueryResult, error) {
	return w.queryProvider(ctx, userID, taskID)
}

func (w *TaskWorkflows) CompileTimelineRenderPlan(userID string, request TimelineRenderPlanRequest) (*editing.Plan, error) {
	return w.compilePlan(userID, request)
}
