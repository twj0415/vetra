//go:build windows

package durablefs

import (
	"errors"
	"os"
	"syscall"

	"golang.org/x/sys/windows"
)

func SyncDirectory(path string) error {
	pathPointer, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return &os.PathError{Op: "open", Path: path, Err: err}
	}

	handle, err := windows.CreateFile(
		pathPointer,
		windows.GENERIC_READ,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE,
		nil,
		windows.OPEN_EXISTING,
		windows.FILE_FLAG_BACKUP_SEMANTICS,
		0,
	)
	if err != nil {
		return &os.PathError{Op: "open", Path: path, Err: err}
	}
	defer windows.CloseHandle(handle)

	err = windows.FlushFileBuffers(handle)
	if isIgnorableDirectoryFlushError(err) {
		return nil
	}
	if err != nil {
		return &os.PathError{Op: "sync", Path: path, Err: err}
	}
	return nil
}

func isIgnorableDirectoryFlushError(err error) bool {
	return errors.Is(err, syscall.ERROR_ACCESS_DENIED)
}
