package asset

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSyncDirectoryReportsMissingPath(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "missing-resource-dir")
	err := syncDirectory(missing)
	if err == nil {
		t.Fatal("syncDirectory() error = nil for a missing path")
	}
	if !os.IsNotExist(err) && !strings.Contains(strings.ToLower(err.Error()), "cannot find") && !strings.Contains(strings.ToLower(err.Error()), "no such file") {
		t.Fatalf("syncDirectory() error = %v, want a missing-path error", err)
	}
}
