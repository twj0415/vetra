package bootstrap

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"

	"infinite-canvas/backend/internal/desktopcontrol"
)

type exportReadFunc func([]byte) (int, error)

func (fn exportReadFunc) Read(p []byte) (int, error) { return fn(p) }

func exportNewFile(ctx context.Context, workspace, destination string, src io.Reader, size int64) desktopcontrol.ExportState {
	dir, state := pinExportDirectory(workspace, filepath.Dir(destination))
	if dir == nil {
		return state
	}
	defer dir.close()
	return dir.write(ctx, filepath.Base(destination), src, size, "")
}

func TestNativeExportConfirmedOverwrite(t *testing.T) {
	workspace, target := t.TempDir(), t.TempDir()
	dir, state := pinExportDirectory(workspace, target)
	if dir == nil {
		t.Fatal(state)
	}
	defer dir.close()
	const name = "existing.mp4"
	path := filepath.Join(target, name)
	write := func(data string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	read := func(want string) {
		t.Helper()
		data, err := os.ReadFile(path)
		if err != nil || string(data) != want {
			t.Fatalf("contents = %q, %v; want %q", data, err, want)
		}
	}
	write("original")
	identity, err := overwriteFileIdentity(path)
	if err != nil {
		t.Fatal(err)
	}
	partial := exportReadFunc(func(p []byte) (int, error) {
		return copy(p, "new"), errors.New("read failed")
	})
	if got := dir.write(context.Background(), name, partial, 3, identity); got != desktopcontrol.ExportWriteFailed {
		t.Fatalf("failed copy: %s", got)
	}
	read("original")
	if got := dir.write(context.Background(), name, bytes.NewReader([]byte("replacement")), 11, identity); got != desktopcontrol.ExportSaved {
		t.Fatalf("confirmed overwrite: %s", got)
	}
	read("replacement")
	identity, err = overwriteFileIdentity(path)
	if err != nil {
		t.Fatal(err)
	}
	changed := exportReadFunc(func(p []byte) (int, error) {
		write("changed while copying")
		return copy(p, "new"), io.EOF
	})
	if got := dir.write(context.Background(), name, changed, 3, identity); got != desktopcontrol.ExportDestinationExists {
		t.Fatalf("changed target: %s", got)
	}
	read("changed while copying")
	if entries, err := os.ReadDir(target); err != nil || len(entries) != 1 || entries[0].Name() != name {
		t.Fatalf("unexpected outputs: %v %v", entries, err)
	}
}

func TestNativeExportStreamsLargeFile(t *testing.T) {
	dir, workspace := t.TempDir(), t.TempDir()
	size := int64(96<<20 + 13)
	remaining := size
	input := exportReadFunc(func(p []byte) (int, error) {
		if len(p) > 64<<10 {
			t.Fatalf("copy requested %d bytes", len(p))
		}
		if remaining == 0 {
			return 0, io.EOF
		}
		n := min(int64(len(p)), remaining)
		for i := range p[:n] {
			p[i] = byte((size - remaining + int64(i)) % 251)
		}
		remaining -= n
		return int(n), nil
	})
	expected := sha256.New()
	target := filepath.Join(dir, "large.mp4")
	if got := exportNewFile(context.Background(), workspace, target, io.TeeReader(input, expected), size); got != desktopcontrol.ExportSaved {
		t.Fatalf("file export: %s", got)
	}
	file, err := os.Open(target)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	actual := sha256.New()
	if n, err := io.Copy(actual, file); err != nil || n != size || !bytes.Equal(expected.Sum(nil), actual.Sum(nil)) {
		t.Fatalf("copied %d of %d bytes: %v", n, size, err)
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 1 || entries[0].Name() != "large.mp4" {
		t.Fatalf("unexpected outputs: %v %v", entries, err)
	}
}

func TestNativeExportCancellationAndLateCollision(t *testing.T) {
	dir, workspace := t.TempDir(), t.TempDir()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	target := filepath.Join(dir, "chosen.wav")
	input := exportReadFunc(func(p []byte) (int, error) {
		cancel()
		return copy(p, "partial"), nil
	})
	if got := exportNewFile(ctx, workspace, target, input, 7); got != desktopcontrol.ExportCancelled {
		t.Fatalf("cancelled export: %s", got)
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Fatalf("cancel left files: %v %v", entries, err)
	}
	input = exportReadFunc(func(p []byte) (int, error) {
		if err := os.WriteFile(target, []byte("existing"), 0o600); err != nil {
			t.Fatal(err)
		}
		return copy(p, "new"), io.EOF
	})
	if got := exportNewFile(context.Background(), workspace, target, input, 3); got != desktopcontrol.ExportDestinationExists {
		t.Fatalf("occupied export: %s", got)
	}
	if contents, err := os.ReadFile(target); err != nil || string(contents) != "existing" {
		t.Fatalf("occupied destination changed: %q %v", contents, err)
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 1 {
		t.Fatalf("collision left temporary files: %v %v", entries, err)
	}
	if got := exportNewFile(context.Background(), workspace, filepath.Join(workspace, "data.mp4"), bytes.NewReader(nil), 0); got != desktopcontrol.ExportDestinationInvalid {
		t.Fatalf("accepted workspace target: %s", got)
	}
}

func TestNativeExportReadFailureLeavesNoFile(t *testing.T) {
	dir, workspace := t.TempDir(), t.TempDir()
	input := exportReadFunc(func(p []byte) (int, error) { return copy(p, "partial"), errors.New("fixture read error") })
	if got := exportNewFile(context.Background(), workspace, filepath.Join(dir, "broken.mp4"), input, 8); got != desktopcontrol.ExportWriteFailed {
		t.Fatalf("read error: %s", got)
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Fatalf("read error left files: %v %v", entries, err)
	}
}

func TestNativeExportWindowsLongUnicodePath(t *testing.T) {
	workspace, base := t.TempDir(), t.TempDir()
	target := base
	for len(target) < 290 {
		target = filepath.Join(target, strings.Repeat("path", 10))
	}
	if err := os.MkdirAll(target, 0o700); err != nil {
		t.Fatal(err)
	}
	assertExportBytes(t, workspace, target, "\u753b\u5e03 \u56fe\u50cf.png")
}

func TestNativeExportWindowsDifferentVolumes(t *testing.T) {
	workspace := t.TempDir()
	root := os.Getenv("VETRA_EXPORT_TEST_SECOND_VOLUME")
	if root == "" {
		t.Skip("set VETRA_EXPORT_TEST_SECOND_VOLUME to a writable fixture directory on another volume")
	}
	if !validExportPath(root) || strings.EqualFold(filepath.VolumeName(root), filepath.VolumeName(workspace)) {
		t.Fatal("fixture directory must be an absolute path on a different volume")
	}
	target, err := os.MkdirTemp(root, "vetra-cross-volume-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.Remove(target); err != nil {
			t.Error(err)
		}
	})
	assertExportBytes(t, workspace, target, "cross-volume.mp4")
}

func assertExportBytes(t *testing.T, workspace, target, name string) {
	t.Helper()
	input := []byte("export fixture content")
	source := filepath.Join(workspace, "source.bin")
	if err := os.WriteFile(source, input, 0o600); err != nil {
		t.Fatal(err)
	}
	file, err := os.Open(source)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	path := filepath.Join(target, name)
	if got := exportNewFile(t.Context(), workspace, path, file, int64(len(input))); got != desktopcontrol.ExportSaved {
		t.Fatalf("export result: %s", got)
	}
	t.Cleanup(func() {
		if err := os.Remove(path); err != nil {
			t.Error(err)
		}
	})
	if contents, err := os.ReadFile(path); err != nil || !bytes.Equal(contents, input) {
		t.Fatalf("unexpected output: %q %v", contents, err)
	}
	if entries, err := os.ReadDir(target); err != nil || len(entries) != 1 || entries[0].Name() != name {
		t.Fatalf("unexpected destination entries: %v %v", entries, err)
	}
}

func TestNativeExportWindowsPinnedDirectoryCannotBeReplaced(t *testing.T) {
	workspace, base := t.TempDir(), t.TempDir()
	target := filepath.Join(base, "target")
	if err := os.Mkdir(target, 0o700); err != nil {
		t.Fatal(err)
	}
	dir, state := pinExportDirectory(workspace, target)
	if dir == nil {
		t.Fatal(state)
	}
	defer dir.close()
	if err := os.Rename(target, filepath.Join(base, "replacement")); err == nil {
		t.Fatal("pinned destination directory could be moved during export")
	}
	if got := dir.write(t.Context(), "chosen.mp4", bytes.NewReader([]byte("safe")), 4, ""); got != desktopcontrol.ExportSaved {
		t.Fatalf("pinned directory export: %s", got)
	}
}

func TestNativeExportProcessTermination(t *testing.T) {
	if directory := os.Getenv("VETRA_EXPORT_TEST_DIRECTORY"); directory != "" {
		ready := false
		input := exportReadFunc(func(p []byte) (int, error) {
			if ready {
				fmt.Println("partial-written")
				// The parent terminates this process before publish or any Go defer.
				time.Sleep(time.Minute)
			}
			ready = true
			return copy(p, "partial"), nil
		})
		exportNewFile(context.Background(), filepath.Join(directory, "workspace"), filepath.Join(directory, "chosen.mp4"), input, 32)
		t.Fatal("copy unexpectedly returned")
	}
	directory := t.TempDir()
	if err := os.Mkdir(filepath.Join(directory, "workspace"), 0o700); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	child := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestNativeExportProcessTermination$")
	child.Env = append(os.Environ(), "VETRA_EXPORT_TEST_DIRECTORY="+directory)
	stdout, err := child.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := child.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cancel(); _ = child.Wait() })
	line, err := bufio.NewReader(stdout).ReadString('\n')
	if err != nil || line != "partial-written\n" {
		t.Fatalf("child did not pause in copy: %q %v", line, err)
	}
	if entries, err := filepath.Glob(filepath.Join(directory, ".vetra-export-*.tmp")); err != nil || len(entries) != 1 {
		t.Fatalf("expected live temporary file: %v %v", entries, err)
	}
	if err := child.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	if err := child.Wait(); err == nil {
		t.Fatal("child did not terminate")
	}
	if entries, err := os.ReadDir(directory); err != nil || len(entries) != 1 || entries[0].Name() != "workspace" {
		t.Fatalf("killed export left files: %v %v", entries, err)
	}
}

func TestNativeExportWindowsPermissionDenied(t *testing.T) {
	directory, workspace := t.TempDir(), t.TempDir()
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	sid := "*" + user.User.Sid.String()
	acl := func(args ...string) {
		t.Helper()
		if out, err := exec.Command("icacls.exe", append([]string{directory}, args...)...).CombinedOutput(); err != nil {
			t.Fatalf("temporary directory ACL: %v %s", err, out)
		}
	}
	acl("/deny", sid+":(WD)")
	t.Cleanup(func() { acl("/remove:d", sid) })
	if got := exportNewFile(t.Context(), workspace, filepath.Join(directory, "blocked.mp4"), bytes.NewReader([]byte("test")), 4); got != desktopcontrol.ExportPermissionDenied {
		t.Fatalf("denied directory result: %s", got)
	}
	if entries, err := os.ReadDir(directory); err != nil || len(entries) != 0 {
		t.Fatalf("denied export left files: %v %v", entries, err)
	}
}

type failingExportOutput struct{ onWrite, onSync error }

func (f failingExportOutput) Write(p []byte) (int, error) {
	if f.onWrite != nil {
		return 0, f.onWrite
	}
	return len(p), nil
}
func (f failingExportOutput) Sync() error { return f.onSync }

func TestNativeExportDiskFullDuringWriteAndSync(t *testing.T) {
	for _, out := range []failingExportOutput{{onWrite: windows.ERROR_DISK_FULL}, {onSync: windows.ERROR_HANDLE_DISK_FULL}} {
		if got := writeExportContents(t.Context(), out, bytes.NewReader([]byte("test")), 4); got != desktopcontrol.ExportDiskFull {
			t.Fatalf("disk full result: %s", got)
		}
	}
}

func TestNativeExportWindowsRealDiskFull(t *testing.T) {
	root := os.Getenv("VETRA_EXPORT_TEST_DISK_FULL_VOLUME")
	if root == "" {
		t.Skip("set VETRA_EXPORT_TEST_DISK_FULL_VOLUME to the drive root of a disposable NTFS test volume")
	}
	workspace := t.TempDir()
	drive := filepath.VolumeName(root)
	if !validExportPath(root) || root != drive+`\` ||
		strings.EqualFold(drive, filepath.VolumeName(workspace)) || strings.EqualFold(drive, os.Getenv("SystemDrive")) {
		t.Fatal("the disposable volume must be a separate absolute drive root")
	}
	rootPath := exportPath(root)
	var fileSystem [32]uint16
	if err := windows.GetVolumeInformation(rootPath, nil, 0, nil, nil, nil, &fileSystem[0], uint32(len(fileSystem))); err != nil {
		t.Fatal(err)
	}
	if !strings.EqualFold(windows.UTF16ToString(fileSystem[:]), "NTFS") {
		t.Fatal("the disposable volume must be NTFS")
	}
	var total, free uint64
	if err := windows.GetDiskFreeSpaceEx(rootPath, nil, &total, &free); err != nil {
		t.Fatal(err)
	}
	if total > 256<<20 || free < 1<<20 {
		t.Fatal("the disposable volume must be at most 256 MiB with at least 1 MiB free")
	}
	target, err := os.MkdirTemp(root, "vetra-disk-full-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.Remove(target); err != nil {
			t.Error(err)
		}
	})
	const name = "existing.mp4"
	const original = "preserve these original bytes"
	path := filepath.Join(target, name)
	if err := os.WriteFile(path, []byte(original), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.Remove(path); err != nil {
			t.Error(err)
		}
	})
	identity, err := overwriteFileIdentity(path)
	if err != nil {
		t.Fatal(err)
	}
	dir, state := pinExportDirectory(workspace, target)
	if dir == nil {
		t.Fatal(state)
	}
	defer dir.close()
	// Attempt to write beyond capacity through the real export file, not a mocked writer.
	size := int64(total) + 1<<20
	data := exportReadFunc(func(p []byte) (int, error) { clear(p); return len(p), nil })
	if got := dir.write(t.Context(), name, io.LimitReader(data, size), size, identity); got != desktopcontrol.ExportDiskFull {
		t.Fatalf("real volume disk full result: %s", got)
	}
	if got, err := os.ReadFile(path); err != nil || string(got) != original {
		t.Fatalf("original changed: %q %v", got, err)
	}
	if entries, err := os.ReadDir(target); err != nil || len(entries) != 1 || entries[0].Name() != name {
		t.Fatalf("disk full left unexpected files: %v %v", entries, err)
	}
}

func BenchmarkNativeExportAllocation(b *testing.B) {
	for _, mib := range []int64{1, 96} {
		b.Run(strconv.FormatInt(mib, 10)+"MiB", func(b *testing.B) {
			directory, workspace := b.TempDir(), b.TempDir()
			target := filepath.Join(directory, "benchmark.mp4")
			size := mib << 20
			input := exportReadFunc(func(p []byte) (int, error) { clear(p); return len(p), nil })
			b.ReportAllocs()
			b.SetBytes(size)
			for b.Loop() {
				if got := exportNewFile(context.Background(), workspace, target, input, size); got != desktopcontrol.ExportSaved {
					b.Fatalf("export result: %s", got)
				}
				if err := os.Remove(target); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}
