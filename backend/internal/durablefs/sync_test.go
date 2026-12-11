package durablefs

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestSyncDirectoryReportsMissingPath(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "missing")
	if err := SyncDirectory(missing); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("SyncDirectory() error = %v, want not-exist", err)
	}
}
