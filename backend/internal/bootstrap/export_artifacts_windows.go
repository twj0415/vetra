package bootstrap

import (
	"os"
	"path/filepath"

	"golang.org/x/sys/windows"
	"infinite-canvas/backend/internal/desktopcontrol"
)

func openExportArtifact(id string) (*os.File, error) {
	path := filepath.Join(os.TempDir(), ".vetra-artifact-"+id)
	h, err := windows.CreateFile(exportPath(path), windows.GENERIC_READ|windows.GENERIC_WRITE|windows.DELETE,
		0, nil, windows.CREATE_NEW, windows.FILE_ATTRIBUTE_TEMPORARY|windows.FILE_FLAG_DELETE_ON_CLOSE, 0)
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(h), path), nil
}

func exportArtifactWriteError(err error) desktopcontrol.ExportState { return exportWriteError(err) }
