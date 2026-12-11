//go:build !windows

package bootstrap

import (
	"context"

	"infinite-canvas/backend/internal/desktopcontrol"
)

func (r *Runtime) ExportOwnedResource(context.Context, string, string, string) desktopcontrol.ExportState {
	return desktopcontrol.ExportDestinationInvalid
}

func (r *Runtime) ExportStagedArtifact(context.Context, string, string, string) desktopcontrol.ExportState {
	return desktopcontrol.ExportDestinationInvalid
}

func (r *Runtime) ExportOwnedResourceBatch(_ context.Context, _ string, items []desktopcontrol.ExportItem) []desktopcontrol.ExportState {
	results := make([]desktopcontrol.ExportState, len(items))
	for i := range results {
		results[i] = desktopcontrol.ExportDestinationInvalid
	}
	return results
}
