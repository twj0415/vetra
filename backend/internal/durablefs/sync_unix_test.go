//go:build unix

package durablefs

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSyncDirectoryFlushesDirectoryHandle(t *testing.T) {
	directory := t.TempDir()
	if err := SyncDirectory(directory); err != nil {
		t.Fatalf("SyncDirectory(%q) error = %v", directory, err)
	}

	file := filepath.Join(directory, "file")
	if err := os.WriteFile(file, []byte("contents"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := SyncDirectory(file); err == nil {
		t.Fatal("SyncDirectory() accepted a regular file")
	}
}
