package bootstrap

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"

	"infinite-canvas/backend/internal/desktopcontrol"
)

func (r *Runtime) ExportOwnedResource(ctx context.Context, resourceID, destination, overwriteIdentity string) desktopcontrol.ExportState {
	if !validExportPath(destination) {
		return desktopcontrol.ExportDestinationInvalid
	}
	dir, state := pinExportDirectory(r.cfg.DataDir, filepath.Dir(destination))
	if dir == nil {
		return state
	}
	defer dir.close()
	return r.exportOwnedResource(ctx, dir, resourceID, filepath.Base(destination), overwriteIdentity)
}

func (r *Runtime) ExportStagedArtifact(ctx context.Context, id, destination, overwriteIdentity string) desktopcontrol.ExportState {
	artifact := r.exportArtifacts.take(id)
	if artifact == nil {
		return desktopcontrol.ExportResourceUnavailable
	}
	defer r.exportArtifacts.release(artifact.file)
	if !validExportPath(destination) {
		return desktopcontrol.ExportDestinationInvalid
	}
	dir, state := pinExportDirectory(r.cfg.DataDir, filepath.Dir(destination))
	if dir == nil {
		return state
	}
	defer dir.close()
	return dir.write(ctx, filepath.Base(destination), artifact.file, artifact.size, overwriteIdentity)
}

func (r *Runtime) ExportOwnedResourceBatch(ctx context.Context, directory string, items []desktopcontrol.ExportItem) []desktopcontrol.ExportState {
	dir, state := pinExportDirectory(r.cfg.DataDir, directory)
	if dir != nil {
		defer dir.close()
	}
	results := make([]desktopcontrol.ExportState, len(items))
	reserved := make(map[string]struct{}, len(items))
	for i, item := range items {
		switch {
		case ctx.Err() != nil:
			results[i] = desktopcontrol.ExportCancelled
		case dir == nil:
			results[i] = state
		default:
			results[i] = r.exportBatchItem(ctx, dir, item, reserved)
		}
	}
	return results
}

func (r *Runtime) exportBatchItem(ctx context.Context, dir *exportDirectory, item desktopcontrol.ExportItem, reserved map[string]struct{}) desktopcontrol.ExportState {
	name := item.FileName
	if !validExportLeaf(name) || strings.HasPrefix(strings.ToLower(name), ".vetra-export-") {
		return desktopcontrol.ExportDestinationInvalid
	}
	ext := filepath.Ext(name)
	stem := strings.TrimSuffix(name, ext)
	for index := 1; index <= 10_000; index++ {
		if ctx.Err() != nil {
			return desktopcontrol.ExportCancelled
		}
		candidate := name
		if index > 1 {
			candidate = fmt.Sprintf("%s (%d)%s", stem, index, ext)
		}
		key := strings.ToLower(candidate)
		if _, taken := reserved[key]; taken {
			continue
		}
		if _, err := os.Lstat(filepath.Join(dir.path, candidate)); err == nil {
			continue
		}
		reserved[key] = struct{}{}
		// Atomic publication also checks for a collision after the directory lookup.
		state := r.exportOwnedResource(ctx, dir, item.ResourceID, candidate, "")
		if state != desktopcontrol.ExportDestinationExists {
			return state
		}
	}
	return desktopcontrol.ExportDestinationExists
}

func (r *Runtime) exportOwnedResource(ctx context.Context, dir *exportDirectory, resourceID, name, overwriteIdentity string) desktopcontrol.ExportState {
	src, err := r.openOwnedResourceFile(resourceID)
	if err != nil {
		return desktopcontrol.ExportResourceUnavailable
	}
	defer src.Close()
	info, err := src.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return desktopcontrol.ExportResourceUnavailable
	}
	if overwriteIdentity != "" && rejectSameFile(src, filepath.Join(dir.path, name)) != nil {
		return desktopcontrol.ExportDestinationInvalid
	}
	return dir.write(ctx, name, src, info.Size(), overwriteIdentity)
}

type exportReader struct {
	ctx context.Context
	in  io.Reader
}

func (r exportReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.in.Read(p)
}

func validExportLeaf(name string) bool {
	return name != "." && name != ".." && filepath.IsLocal(name) && !strings.ContainsAny(name, `\/:*?"<>|`) && strings.TrimRight(name, " .") == name && strings.IndexFunc(name, func(r rune) bool { return r < 32 }) == -1
}

func validExportPath(path string) bool {
	return len(filepath.VolumeName(path)) == 2 && filepath.IsAbs(path) && filepath.Clean(path) == path
}

type exportDirectory struct {
	path string
	dirs []windows.Handle
}

func (d *exportDirectory) close() {
	for i := len(d.dirs) - 1; i >= 0; i-- {
		_ = windows.CloseHandle(d.dirs[i])
	}
}

func pinExportDirectory(workspace, path string) (*exportDirectory, desktopcontrol.ExportState) {
	if !validExportPath(path) {
		return nil, desktopcontrol.ExportDestinationInvalid
	}
	parts := strings.Split(path[3:], `\`)
	if path[3:] == "" {
		parts = nil
	}
	if len(parts) > 64 {
		return nil, desktopcontrol.ExportDestinationInvalid
	}
	for _, part := range parts {
		if !validExportLeaf(part) {
			return nil, desktopcontrol.ExportDestinationInvalid
		}
	}
	workspaceInfo, err := os.Stat(workspace)
	if err != nil || !workspaceInfo.IsDir() {
		return nil, desktopcontrol.ExportDestinationInvalid
	}
	parent := path[:3]
	drive := windows.GetDriveType(windows.StringToUTF16Ptr(parent))
	if drive != windows.DRIVE_FIXED && drive != windows.DRIVE_REMOVABLE {
		return nil, desktopcontrol.ExportDestinationInvalid
	}
	var device [1024]uint16
	if _, err := windows.QueryDosDevice(windows.StringToUTF16Ptr(path[:2]), &device[0], uint32(len(device))); err != nil ||
		!strings.HasPrefix(windows.UTF16ToString(device[:]), `\Device\`) {
		return nil, desktopcontrol.ExportDestinationInvalid
	}
	// Retain each ancestor without delete sharing, preventing a directory swap
	// between the dialog's path check, temporary creation and atomic publication.
	target := &exportDirectory{path: path, dirs: make([]windows.Handle, 0, len(parts)+1)}
	keep := false
	defer func() {
		if !keep {
			target.close()
		}
	}()
	for i := 0; ; i++ {
		dir, err := openExportDirectory(parent)
		if err != nil {
			if exportWriteError(err) == desktopcontrol.ExportPermissionDenied {
				return nil, desktopcontrol.ExportPermissionDenied
			}
			return nil, desktopcontrol.ExportDestinationInvalid
		}
		target.dirs = append(target.dirs, dir)
		info, err := os.Stat(parent)
		if err != nil || os.SameFile(info, workspaceInfo) {
			return nil, desktopcontrol.ExportDestinationInvalid
		}
		if i == len(parts) {
			break
		}
		parent = filepath.Join(parent, parts[i])
	}
	var flags uint32
	if err := windows.GetVolumeInformationByHandle(target.dirs[len(target.dirs)-1], nil, 0, nil, nil, &flags, nil, 0); err != nil || flags&windows.FILE_SUPPORTS_HARD_LINKS == 0 {
		return nil, desktopcontrol.ExportDestinationInvalid
	}
	keep = true
	return target, ""
}

func (d *exportDirectory) write(ctx context.Context, name string, src io.Reader, size int64, overwriteIdentity string) desktopcontrol.ExportState {
	if !validExportLeaf(name) || strings.HasPrefix(strings.ToLower(name), ".vetra-export-") {
		return desktopcontrol.ExportDestinationInvalid
	}
	name16, err := windows.UTF16FromString(name)
	if err != nil || len(name16) > 256 {
		return desktopcontrol.ExportDestinationInvalid
	}
	destination := filepath.Join(d.path, name)
	replace := overwriteIdentity != ""
	if replace {
		if state := validateOverwrite(destination, overwriteIdentity); state != desktopcontrol.ExportSaved {
			return state
		}
	} else if _, err := os.Lstat(destination); !errors.Is(err, os.ErrNotExist) {
		if err == nil {
			return desktopcontrol.ExportDestinationExists
		}
		if exportWriteError(err) == desktopcontrol.ExportPermissionDenied {
			return desktopcontrol.ExportPermissionDenied
		}
		return desktopcontrol.ExportDestinationInvalid
	}
	if ctx.Err() != nil {
		return desktopcontrol.ExportCancelled
	}
	path := filepath.Join(d.path, ".vetra-export-"+rand.Text()+".tmp")
	fd, err := windows.CreateFile(exportPath(path), windows.GENERIC_WRITE|windows.DELETE, windows.FILE_SHARE_DELETE, nil, windows.CREATE_NEW, windows.FILE_ATTRIBUTE_NORMAL|windows.FILE_FLAG_DELETE_ON_CLOSE, 0)
	if err != nil {
		return exportWriteError(err)
	}
	file := os.NewFile(uintptr(fd), path)
	defer file.Close()
	if state := writeExportContents(ctx, file, src, size); state != desktopcontrol.ExportSaved {
		return state
	}
	if replace {
		if state := validateOverwrite(destination, overwriteIdentity); state != desktopcontrol.ExportSaved {
			return state
		}
	}
	if ctx.Err() != nil {
		return desktopcontrol.ExportCancelled
	}
	if err := publishExport(fd, d.dirs[len(d.dirs)-1], name16[:len(name16)-1], replace); err != nil {
		if errors.Is(err, windows.STATUS_OBJECT_NAME_COLLISION) {
			return desktopcontrol.ExportDestinationExists
		}
		return exportWriteError(err)
	}
	return desktopcontrol.ExportSaved
}

func validateOverwrite(path, expected string) desktopcontrol.ExportState {
	identity, err := overwriteFileIdentity(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return desktopcontrol.ExportDestinationExists
		}
		if errors.Is(err, os.ErrInvalid) {
			return desktopcontrol.ExportDestinationInvalid
		}
		return exportWriteError(err)
	}
	if identity != expected {
		return desktopcontrol.ExportDestinationExists
	}
	return desktopcontrol.ExportSaved
}

func overwriteFileIdentity(path string) (string, error) {
	fd, err := windows.CreateFile(exportPath(path), windows.FILE_READ_ATTRIBUTES,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil,
		windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return "", err
	}
	defer windows.CloseHandle(fd)
	var info windows.ByHandleFileInformation
	if err := windows.GetFileInformationByHandle(fd, &info); err != nil {
		return "", err
	}
	if info.FileAttributes&(windows.FILE_ATTRIBUTE_DIRECTORY|windows.FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
		return "", os.ErrInvalid
	}
	return fmt.Sprintf("%08x%08x%08x%08x%08x%08x%08x%08x%08x", info.VolumeSerialNumber,
		info.FileIndexHigh, info.FileIndexLow, info.CreationTime.HighDateTime, info.CreationTime.LowDateTime,
		info.LastWriteTime.HighDateTime, info.LastWriteTime.LowDateTime, info.FileSizeHigh, info.FileSizeLow), nil
}

type exportOutput interface {
	io.Writer
	Sync() error
}

func writeExportContents(ctx context.Context, file exportOutput, src io.Reader, size int64) desktopcontrol.ExportState {
	// CopyBuffer must not dispatch to os.File.ReadFrom or a source WriteTo.
	input := io.LimitReader(exportReader{ctx, src}, size)
	written, err := io.CopyBuffer(struct{ io.Writer }{file}, input, make([]byte, 64<<10))
	if ctx.Err() != nil {
		return desktopcontrol.ExportCancelled
	}
	if err != nil {
		return exportWriteError(err)
	}
	if written != size {
		return desktopcontrol.ExportWriteFailed
	}
	if err := file.Sync(); err != nil {
		return exportWriteError(err)
	}
	if ctx.Err() != nil {
		return desktopcontrol.ExportCancelled
	}
	return desktopcontrol.ExportSaved
}

func exportWriteError(err error) desktopcontrol.ExportState {
	switch {
	case errors.Is(err, windows.ERROR_DISK_FULL), errors.Is(err, windows.ERROR_HANDLE_DISK_FULL), errors.Is(err, windows.STATUS_DISK_FULL), errors.Is(err, windows.ERROR_DISK_QUOTA_EXCEEDED), errors.Is(err, windows.STATUS_QUOTA_EXCEEDED):
		return desktopcontrol.ExportDiskFull
	case errors.Is(err, windows.ERROR_ACCESS_DENIED), errors.Is(err, windows.ERROR_WRITE_PROTECT), errors.Is(err, windows.STATUS_ACCESS_DENIED), errors.Is(err, windows.STATUS_MEDIA_WRITE_PROTECTED):
		return desktopcontrol.ExportPermissionDenied
	default:
		return desktopcontrol.ExportWriteFailed
	}
}

func exportPath(path string) *uint16 { return windows.StringToUTF16Ptr(`\\?\` + path) }

func openExportDirectory(path string) (windows.Handle, error) {
	fd, err := windows.CreateFile(exportPath(path), windows.FILE_READ_ATTRIBUTES|windows.FILE_TRAVERSE, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return 0, err
	}
	var info windows.ByHandleFileInformation
	if err := windows.GetFileInformationByHandle(fd, &info); err != nil || info.FileAttributes&(windows.FILE_ATTRIBUTE_DIRECTORY|windows.FILE_ATTRIBUTE_REPARSE_POINT) != windows.FILE_ATTRIBUTE_DIRECTORY {
		_ = windows.CloseHandle(fd)
		return 0, os.ErrInvalid
	}
	return fd, nil
}

func publishExport(file, directory windows.Handle, name []uint16, replace bool) error {
	// Publish a second name only after sync. Closing the handle deletes the
	// original temporary name even when Windows terminates the process.
	info := struct {
		replaceIfExists uint32
		rootDirectory   windows.Handle
		fileNameLength  uint32
		fileName        [255]uint16
	}{rootDirectory: directory, fileNameLength: uint32(2 * len(name))}
	if replace {
		info.replaceIfExists = 1
	}
	copy(info.fileName[:], name)
	var status windows.IO_STATUS_BLOCK
	length := uint32(unsafe.Offsetof(info.fileName)) + info.fileNameLength
	const fileLinkInformation = 11 // FILE_LINK_INFORMATION, not FileLinkInformationEx.
	return windows.NtSetInformationFile(file, &status, (*byte)(unsafe.Pointer(&info)), length, fileLinkInformation)
}
