package handler

import (
	"context"
	"fmt"
	"net/http"
	"reflect"
	"time"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/appearance"
	"infinite-canvas/backend/internal/assistantruntime"
	"infinite-canvas/backend/internal/conversation"
	"infinite-canvas/backend/internal/diagnostics"
	"infinite-canvas/backend/internal/eagle"
	"infinite-canvas/backend/internal/editing"
	"infinite-canvas/backend/internal/localapp"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/textreplay"
	"infinite-canvas/backend/internal/workspace"

	"github.com/gin-gonic/gin"
)

// RequestCoordinator is the narrow runtime boundary required by request
// throttling. Keeping it separate from app.Service prevents handlers from
// depending on process-global mutable state and makes multiple runtimes safe.
type RequestCoordinator interface {
	AllowRequest(context.Context, string, int, time.Duration) (bool, error)
	RequestRetryAfter(context.Context, string, time.Duration) time.Duration
}

type ProviderConfig interface {
	ReadLocalModelConfig() ([]byte, error)
	SaveLocalModelConfig([]byte) error
}

type VersionedProviderConfig interface {
	ProviderConfig
	LoadEffectiveModelConfig() (workspace.EffectiveModelConfig, workspace.ConfigHealth, error)
	SaveLocalModelConfigRevision([]byte, int64) (int64, error)
}

type RuntimeDependencies struct {
	RequestCoordinator RequestCoordinator
	ProviderConfig     ProviderConfig
	Assets             localapp.AssetPort
	Projects           localapp.ProjectPort
	Tasks              localapp.TaskPort
	Generation         localapp.GenerationPort
	TaskWorkflows      TaskWorkflows
	Conversations      *conversation.Service
	// TextReplay is the archive owned by the runtime.
	TextReplay  textreplay.API
	Eagle       *eagle.Client
	Diagnostics *diagnostics.Service
	Appearance  *appearance.Service
	// AssistantHost is the per-runtime supervisor for the built-in agent-host child.
	// Separate runtimes must not share this value.
	AssistantHost *assistantruntime.Host
	// DesktopTrust verifies both the launch token and the separate desktop UI bootstrap credential.
	// 桌面形态用它代替开发引导开关签发 UI 会话；服务端形态为 nil。
	DesktopTrust func(*http.Request) bool
}

// TaskWorkflows contains operations that coordinate task delivery and editing.
type TaskWorkflows interface {
	RecoverTaskDelivery(string, string) (*model.Task, error)
	QueryFailedProviderTask(context.Context, string, string) (*app.ProviderTaskQueryResult, error)
	CompileTimelineRenderPlan(string, app.TimelineRenderPlanRequest) (*editing.Plan, error)
}

// Validate assembly before registering routes. Isolated route middleware may
// still carry only the dependencies needed by that group.
func (d RuntimeDependencies) validate() error {
	for _, dependency := range []struct {
		name  string
		value any
	}{
		{"request coordinator", d.RequestCoordinator}, {"provider config", d.ProviderConfig},
		{"assets", d.Assets}, {"projects", d.Projects}, {"tasks", d.Tasks},
		{"generation", d.Generation}, {"task workflows", d.TaskWorkflows}, {"text replay", d.TextReplay},
		{"eagle", d.Eagle}, {"diagnostics", d.Diagnostics}, {"appearance", d.Appearance},
	} {
		if dependency.value == nil {
			return fmt.Errorf("HTTP 装配缺少依赖：%s", dependency.name)
		}
		value := reflect.ValueOf(dependency.value)
		if (value.Kind() == reflect.Pointer || value.Kind() == reflect.Interface) && value.IsNil() {
			return fmt.Errorf("HTTP 装配缺少依赖：%s", dependency.name)
		}
	}
	return nil
}

const runtimeDependenciesKey = "canvas.runtime-dependencies"

func RuntimeDependenciesMiddleware(dependencies RuntimeDependencies) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Set(runtimeDependenciesKey, dependencies)
		c.Next()
	}
}

func runtimeDependencies(c *gin.Context) (RuntimeDependencies, bool) {
	value, ok := c.Get(runtimeDependenciesKey)
	if !ok {
		return RuntimeDependencies{}, false
	}
	dependencies, ok := value.(RuntimeDependencies)
	return dependencies, ok
}
