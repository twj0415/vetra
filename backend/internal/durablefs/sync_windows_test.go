//go:build windows

package durablefs

import (
	"fmt"
	"os"
	"syscall"
	"testing"

	"golang.org/x/sys/windows"
)

func TestSyncDirectoryFlushesWindowsDirectoryHandle(t *testing.T) {
	if err := SyncDirectory(t.TempDir()); err != nil {
		t.Fatalf("SyncDirectory() error = %v", err)
	}
}

func TestIgnorableDirectoryFlushErrorIsLimitedToAccessDenied(t *testing.T) {
	if !isIgnorableDirectoryFlushError(syscall.ERROR_ACCESS_DENIED) {
		t.Fatal("directory flush access denied should be ignored")
	}
	if !isIgnorableDirectoryFlushError(fmt.Errorf("flush directory: %w", syscall.ERROR_ACCESS_DENIED)) {
		t.Fatal("wrapped access denied should be ignored")
	}
	if isIgnorableDirectoryFlushError(windows.ERROR_INVALID_HANDLE) {
		t.Fatal("invalid handles must be reported")
	}
	if isIgnorableDirectoryFlushError(os.ErrPermission) {
		t.Fatal("generic permission errors must be reported")
	}
	if isIgnorableDirectoryFlushError(nil) {
		t.Fatal("nil error is not an access-denied flush")
	}
}
