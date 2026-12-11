package desktopcontrol

import (
	"context"
	"time"
)

type ExportState string

const MaxExportItems = 200

const (
	ExportSaved               ExportState = "saved"
	ExportResourceUnavailable ExportState = "resource_unavailable"
	ExportDestinationInvalid  ExportState = "destination_invalid"
	ExportDestinationExists   ExportState = "destination_exists"
	ExportWriteFailed         ExportState = "write_failed"
	ExportDiskFull            ExportState = "disk_full"
	ExportPermissionDenied    ExportState = "permission_denied"
	ExportCancelled           ExportState = "cancelled"

	exportRunning ExportState = "running"
)

type exportTarget struct {
	ResourceID        string `json:"resourceId"`
	ArtifactID        string `json:"artifactId"`
	Destination       string `json:"destination"`
	OverwriteIdentity string `json:"overwriteIdentity"`
}

type ExportItem struct {
	ResourceID string `json:"resourceId"`
	FileName   string `json:"fileName"`
}

type exportBatchTarget struct {
	Directory string       `json:"directory"`
	Items     []ExportItem `json:"items"`
}

type exportBatchReceipt struct {
	State string        `json:"state"`
	Items []ExportState `json:"items"`
}

type exportLookup struct {
	OperationID string `json:"operationId"`
}

type exportReceipt struct {
	State ExportState `json:"state"`
}

// The control loop owns the current receipt; only the file copy runs outside it.
type exportSlot struct {
	id     string
	batch  bool
	result []ExportState
	done   <-chan []ExportState
	cancel context.CancelFunc
}

func (s *exportSlot) start(ctx context.Context, runtime Runtime, id string, target exportTarget) ExportState {
	return s.run(ctx, id, false, func(ctx context.Context) []ExportState {
		if target.ArtifactID != "" {
			return []ExportState{runtime.ExportStagedArtifact(ctx, target.ArtifactID, target.Destination, target.OverwriteIdentity)}
		}
		return []ExportState{runtime.ExportOwnedResource(ctx, target.ResourceID, target.Destination, target.OverwriteIdentity)}
	})
}

func (s *exportSlot) startBatch(ctx context.Context, runtime Runtime, id string, target exportBatchTarget) ExportState {
	return s.run(ctx, id, true, func(ctx context.Context) []ExportState {
		return runtime.ExportOwnedResourceBatch(ctx, target.Directory, target.Items)
	})
}

func (s *exportSlot) run(ctx context.Context, id string, batch bool, run func(context.Context) []ExportState) ExportState {
	s.poll()
	if s.done != nil {
		return "busy"
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	done := make(chan []ExportState, 1)
	*s = exportSlot{id: id, batch: batch, done: done, cancel: cancel}
	go func() {
		defer cancel()
		done <- run(ctx)
	}()
	return exportRunning
}

func (s *exportSlot) status(id string) ExportState {
	if id != s.id || s.batch {
		return "not_found"
	}
	s.poll()
	if s.done != nil {
		return exportRunning
	}
	return s.result[0]
}

func (s *exportSlot) batchStatus(id string) exportBatchReceipt {
	if id != s.id || !s.batch {
		return exportBatchReceipt{"not_found", []ExportState{}}
	}
	s.poll()
	if s.done != nil {
		return exportBatchReceipt{"running", []ExportState{}}
	}
	return exportBatchReceipt{"finished", s.result}
}

func (s *exportSlot) poll() {
	select {
	case s.result = <-s.done:
		s.done = nil
	default:
	}
}

func (s *exportSlot) stop(ctx context.Context) error {
	if s.done == nil {
		return nil
	}
	s.cancel()
	select {
	case s.result = <-s.done:
		s.done = nil
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
