package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	contract "infinite-canvas/backend/contracts/desktop"
	"infinite-canvas/backend/internal/bootstrap"
	"infinite-canvas/backend/internal/desktopstorage"
	"infinite-canvas/backend/internal/runtimeinfo"

	"golang.org/x/sys/windows"
)

const storageCrashMarker = "isolated storage crash fixture\n"
const storageCrashSignal = "VETRA-STORAGE-CRASH "

func TestStorageMigrationCrashChild(t *testing.T) {
	fixture := os.Getenv("VETRA_STORAGE_CRASH_FIXTURE")
	if fixture == "" {
		t.Skip("requires an isolated crash fixture")
	}
	marker, err := os.ReadFile(filepath.Join(fixture, ".vetra-p2-fixture"))
	if !filepath.IsAbs(fixture) || err != nil || string(marker) != storageCrashMarker {
		t.Fatal("isolated crash fixture marker unavailable")
	}
	root, targets := filepath.Join(fixture, "workspace"), filepath.Join(fixture, "storage-targets")
	target := filepath.Join(targets, "destination")
	if err := checkFixtureScope(root, targets); err != nil {
		t.Fatal(err)
	}
	opened, reason, err := startRuntime(t.Context(), root, targets, "", func(string) error { return nil })
	if err != nil {
		t.Fatalf("open fixture: %s: %v", reason, err)
	}
	source := opened.(*sidecarRuntime)
	t.Cleanup(func() { _ = closeStorageRuntime(source.Runtime) })
	client := childProcess{base: source.BaseURL(), launch: source.LaunchToken()}
	client.http(t, "POST", "/projects", `{"name":"P5 crash matrix project"}`, client.launch, bootstrap.TauriWindowsOrigin, "", 200)
	http.DefaultClient.CloseIdleConnections()
	if err := os.WriteFile(filepath.Join(root, "fixture.bin"), []byte("migration payload"), 0600); err != nil {
		t.Fatal(err)
	}
	stop := os.Getenv("VETRA_STORAGE_CRASH_CHECKPOINT")
	switched := source.migrateStorage(t.Context(), target, func(step string) {
		if step == stop {
			fmt.Fprintf(os.Stdout, "%s%s %s\n", storageCrashSignal, step, source.DesktopWorkspaceID())
			var blocked [1]byte
			_, _ = io.ReadFull(os.Stdin, blocked[:])
		}
	})
	if next, ok := switched.Runtime.(*sidecarRuntime); ok {
		_ = closeStorageRuntime(next.Runtime)
	}
	t.Fatalf("child was not terminated at %q: %v", stop, switched.Err)
}

func TestWindowsStorageMigrationCrashBoundaries(t *testing.T) {
	binary := buildTestSidecar(t)
	for _, tc := range []struct {
		checkpoint string
		phase      desktopstorage.MigrationPhase
		committed  bool
	}{
		{string(desktopstorage.MigrationPrepared), desktopstorage.MigrationPrepared, false},
		{string(desktopstorage.MigrationSourceClosed), desktopstorage.MigrationSourceClosed, false},
		{string(desktopstorage.MigrationCopied), desktopstorage.MigrationCopied, false},
		{string(desktopstorage.MigrationTargetValidated), desktopstorage.MigrationTargetValidated, false},
		{storagePointerWritten, desktopstorage.MigrationTargetValidated, true},
		{string(desktopstorage.MigrationPointerCommitted), desktopstorage.MigrationPointerCommitted, true},
		{string(desktopstorage.MigrationCompleted), desktopstorage.MigrationCompleted, true},
	} {
		t.Run(tc.checkpoint, func(t *testing.T) {
			fixture := t.TempDir()
			root, targets := filepath.Join(fixture, "workspace"), filepath.Join(fixture, "storage-targets")
			target := filepath.Join(targets, "destination")
			for _, dir := range []string{root, targets} {
				if err := os.Mkdir(dir, 0700); err != nil {
					t.Fatal(err)
				}
			}
			if err := os.WriteFile(filepath.Join(fixture, ".vetra-p2-fixture"), []byte(storageCrashMarker), 0600); err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
			defer cancel()
			child := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestStorageMigrationCrashChild$", "-test.v")
			child.Env = append(os.Environ(), "VETRA_AGENT_MAX_REQUESTS=0", "VETRA_STORAGE_CRASH_FIXTURE="+fixture,
				"VETRA_STORAGE_CRASH_CHECKPOINT="+tc.checkpoint)
			stdin, err := child.StdinPipe()
			if err != nil {
				t.Fatal(err)
			}
			defer stdin.Close()
			stdout, err := child.StdoutPipe()
			if err != nil {
				t.Fatal(err)
			}
			child.Stderr = child.Stdout
			if err := child.Start(); err != nil {
				t.Fatal(err)
			}
			waited := false
			defer func() {
				if !waited {
					_ = child.Process.Kill()
					_ = child.Wait()
				}
			}()
			var output strings.Builder
			var workspaceID string
			scanner := bufio.NewScanner(stdout)
			for scanner.Scan() {
				line := scanner.Text()
				if payload, ok := strings.CutPrefix(line, storageCrashSignal+tc.checkpoint+" "); ok {
					workspaceID = payload
					break
				}
				output.WriteString(line + "\n")
			}
			if workspaceID == "" {
				t.Fatalf("checkpoint unavailable: %v\n%s", scanner.Err(), output.String())
			}
			if err := child.Process.Kill(); err != nil {
				t.Fatal(err)
			}
			err = child.Wait()
			waited = true
			if err == nil {
				t.Fatal("migration process exited normally")
			}

			journalPath := filepath.Join(root, ".storage-migration.json")
			var journal struct{ Phase desktopstorage.MigrationPhase }
			body, err := os.ReadFile(journalPath)
			if err != nil || json.Unmarshal(body, &journal) != nil || journal.Phase != tc.phase {
				t.Fatalf("durable journal phase = %q, want %q: %v", journal.Phase, tc.phase, err)
			}
			want, other := root, target
			if tc.committed {
				want, other = target, root
			}
			if dir, err := desktopstorage.Resolve(root); err != nil || dir != want {
				t.Fatalf("durable directory = %q, want %q: %v", dir, want, err)
			}
			verifyStorageCrashRestart(t, binary, root, want, other, workspaceID)
		})
	}
}

func verifyStorageCrashRestart(t *testing.T, binary, root, want, other, workspaceID string) {
	t.Helper()
	recovered := startChild(t, binary, root)
	recovered.ready(t)
	if recovered.workspace != workspaceID {
		t.Fatal("workspace identity changed after restart")
	}
	if got := recovered.http(t, "GET", "/projects", "", recovered.launch, bootstrap.TauriWindowsOrigin, "", 200); !bytes.Contains(got, []byte("P5 crash matrix project")) {
		t.Fatal("project is unavailable after restart")
	}
	if info, ok := runtimeinfo.Discover(want); !ok || info.PID != recovered.cmd.Process.Pid {
		t.Fatal("discovery did not publish the recovered process")
	}
	if _, ok := runtimeinfo.Discover(other); ok {
		t.Fatal("the unselected workspace advertised a live process")
	}
	for _, dir := range []string{root, want} {
		if data, err := os.ReadFile(filepath.Join(dir, "fixture.bin")); err != nil || string(data) != "migration payload" {
			t.Fatalf("workspace payload was lost or changed: %v", err)
		}
	}
	if _, err := os.Stat(filepath.Join(root, ".storage-migration.json")); !os.IsNotExist(err) {
		t.Fatalf("successful restart did not clear the migration journal: %v", err)
	}
	if err := recovered.in.Close(); err != nil {
		t.Fatal(err)
	}
	recovered.finish(t, true)
}

func TestSidecarRecoversAfterKillDuringStorageMigration(t *testing.T) {
	binary := buildTestSidecar(t)
	root, target := t.TempDir(), t.TempDir()
	old := startChild(t, binary, root)
	old.ready(t)
	old.http(t, "POST", "/projects", `{"name":"P5 forced interruption fixture"}`, old.launch, bootstrap.TauriWindowsOrigin, "", 200)
	http.DefaultClient.CloseIdleConnections()
	path := filepath.Join(root, "blocked-fixture.bin")
	if err := os.WriteFile(path, []byte("owned test fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		t.Fatal(err)
	}
	// Hold a fixture file open so the journal stays at sourceClosed while the
	// actual migration cannot read the snapshot. Do not lock the database.
	handle, err := windows.CreateFile(name, windows.GENERIC_READ, 0, nil, windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = windows.CloseHandle(handle) })
	input, err := json.Marshal(map[string]string{"action": "migrate", "target": target})
	if err != nil {
		t.Fatal(err)
	}
	start := old.request(t, "1", contract.MethodStorageStart, string(input))
	if !start.OK || !bytes.Contains(start.Payload, []byte(`"state":"running"`)) {
		t.Fatal("sidecar did not start the storage operation")
	}
	discoveryPath, err := runtimeinfo.Path(root)
	if err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(8 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		if _, err := os.Stat(discoveryPath); os.IsNotExist(err) {
			break
		}
		if time.Now().After(deadline) {
			status := old.request(t, "2", contract.MethodStorageStatus, `{"operationId":"1"}`)
			var receipt struct{ State, Message string }
			_ = json.Unmarshal(status.Payload, &receipt)
			t.Fatalf("migration did not take the source runtime offline: %s %s", receipt.State, receipt.Message)
		}
	}
	if err := old.cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	old.finish(t, false)
	journalPath := filepath.Join(root, ".storage-migration.json")
	var journal struct{ Phase string }
	if body, err := os.ReadFile(journalPath); err != nil || json.Unmarshal(body, &journal) != nil {
		t.Fatalf("interruption did not leave a readable journal: %v", err)
	}
	if journal.Phase != string(desktopstorage.MigrationPrepared) && journal.Phase != string(desktopstorage.MigrationSourceClosed) {
		t.Fatalf("unexpected durable phase at interruption: %s", journal.Phase)
	}
	recovered := startChild(t, binary, root)
	recovered.ready(t)
	if recovered.workspace != old.workspace {
		t.Fatal("restarted sidecar changed workspace identity")
	}
	if got := recovered.http(t, "GET", "/projects", "", recovered.launch, bootstrap.TauriWindowsOrigin, "", 200); !bytes.Contains(got, []byte("P5 forced interruption fixture")) {
		t.Fatal("restarted sidecar did not recover the project")
	}
	if current, err := desktopstorage.Resolve(root); err != nil || current != root {
		t.Fatalf("uncommitted target replaced the original directory: %v", err)
	}
	if _, ok := runtimeinfo.Discover(target); ok {
		t.Fatal("uncommitted target advertised a runtime")
	}
	if _, err := os.Stat(journalPath); !os.IsNotExist(err) {
		t.Fatalf("recovered sidecar retained the interrupted migration journal: %v", err)
	}
	if err := recovered.in.Close(); err != nil {
		t.Fatal(err)
	}
	recovered.finish(t, true)
}
