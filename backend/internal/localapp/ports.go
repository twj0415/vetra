package localapp

import (
	"context"
	"mime/multipart"

	"infinite-canvas/backend/internal/model"
	localproject "infinite-canvas/backend/internal/project"
	localtask "infinite-canvas/backend/internal/task"
)

// HTTP consumers bind each domain directly during route assembly.
type ProjectPort interface {
	ListProjects(string) ([]localproject.Summary, error)
}

type AssetPort interface {
	Resources(string, int) ([]model.Resource, error)
	UploadLocalResource(string, *multipart.FileHeader, string, int, int, int64, ...string) (*model.Resource, error)
}

type TaskPort interface {
	Get(string, string) (*model.Task, error)
	FindOperation(string, string, string) (*model.Task, error)
	Retry(string, string) (*model.Task, error)
	Cancel(context.Context, string, string) (*model.Task, error)
	Logs(string, string) ([]model.TaskLog, error)
	TasksWithOptions(string, localtask.ListOptions) ([]localtask.Summary, error)
	CreateTimelineRenderTask(string, localtask.TimelineRenderCreateRequest) (*model.Task, error)
	CreateTimelineTranscriptionTask(string, localtask.TimelineTranscriptionCreateRequest) (*model.Task, error)
}

type GenerationPort interface {
	CreateTask(string, localtask.CreateRequest) (*model.Task, error)
}
