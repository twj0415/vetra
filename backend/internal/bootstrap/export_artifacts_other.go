//go:build !windows

package bootstrap

import (
	"os"

	"infinite-canvas/backend/internal/desktopcontrol"
)

func openExportArtifact(id string) (*os.File, error) {
	file, err := os.CreateTemp("", ".vetra-artifact-"+id+"-")
	if err != nil {
		return nil, err
	}
	if err := os.Remove(file.Name()); err != nil {
		_ = file.Close()
		return nil, err
	}
	return file, nil
}

func exportArtifactWriteError(error) desktopcontrol.ExportState {
	return desktopcontrol.ExportWriteFailed
}
