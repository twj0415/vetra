package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"infinite-canvas/backend/internal/bootstrap"
	"infinite-canvas/backend/internal/desktopstorage"
	"infinite-canvas/backend/internal/runtimeinfo"
)

func TestClosedSourceRetainsWorkspaceLockDuringMigration(t *testing.T) {
	t.Setenv("VETRA_AGENT_MAX_REQUESTS", "0")
	source := t.TempDir()
	runtime, _, err := openRuntime(t.Context(), desktopBackendConfig(source), func(string) error { return nil })
	if err != nil {
		_ = closeStorageRuntime(runtime)
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = closeStorageRuntime(runtime) })
	closedSource, err := runtime.CloseForStorageMigration(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = closedSource.Close() })
	if runtime.Ready() {
		t.Fatal("source runtime still accepts work")
	}
	if contender, err := runtimeinfo.LockWorkspace(source); err == nil {
		_ = contender.Close()
		t.Fatal("workspace was unlocked before copying")
	}
	reopened, err := closedSource.Open(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = closeStorageRuntime(reopened) })
	if err := closedSource.Close(); err != nil {
		t.Fatal(err)
	}
	if contender, err := runtimeinfo.LockWorkspace(source); err == nil {
		_ = contender.Close()
		t.Fatal("source lock was released after ownership transferred to the reopened runtime")
	}
	if err := closeStorageRuntime(reopened); err != nil {
		t.Fatal(err)
	}
	lock, err := runtimeinfo.LockWorkspace(source)
	if err != nil {
		t.Fatal(err)
	}
	if err := lock.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestStorageSwitchCommitsBeforeActivatingTarget(t *testing.T) {
	for _, tc := range []struct {
		name          string
		obstructWrite bool
		lockTarget    bool
	}{
		{name: "commit selects the target"},
		{name: "failed commit reactivates the source", obstructWrite: true},
		{name: "busy target keeps the source online", lockTarget: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("VETRA_AGENT_MAX_REQUESTS", "0")
			root, source, target := t.TempDir(), t.TempDir(), t.TempDir()
			original, _, err := openRuntime(t.Context(), desktopBackendConfig(source), func(string) error { return nil })
			if err != nil {
				_ = closeStorageRuntime(original)
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = closeStorageRuntime(original) })
			if tc.obstructWrite {
				if err := os.Mkdir(filepath.Join(root, "storage-location.json"), 0700); err != nil {
					t.Fatal(err)
				}
			} else if err := desktopstorage.Save(root, source, ""); err != nil {
				t.Fatal(err)
			}
			client := childProcess{base: original.BaseURL(), launch: original.LaunchToken()}
			client.http(t, "POST", "/projects", `{"name":"P5 storage switch fixture"}`, client.launch, bootstrap.TauriWindowsOrigin, "", 200)
			if tc.lockTarget {
				lock, err := runtimeinfo.LockWorkspace(target)
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { _ = lock.Close() })
			}

			sourceRuntime := &sidecarRuntime{Runtime: original, root: root, dir: source}
			result := sourceRuntime.MigrateStorage(t.Context(), target)
			if tc.lockTarget {
				if result.Runtime != nil || result.Err == nil || result.Unavailable || !original.Ready() {
					t.Fatalf("busy target disrupted the original runtime: %+v", result)
				}
				if entries, err := os.ReadDir(target); err != nil || len(entries) != 0 {
					t.Fatalf("busy target was modified: %v", err)
				}
				return
			}
			active, ok := result.Runtime.(*sidecarRuntime)
			if !ok || result.Unavailable {
				t.Fatalf("migration did not return an active runtime: %v", result.Err)
			}
			t.Cleanup(func() { _ = closeStorageRuntime(active.Runtime) })
			if (result.Err != nil) != tc.obstructWrite {
				t.Fatalf("unexpected migration result: %v", result.Err)
			}
			wantActive, wantInactive := target, source
			if tc.obstructWrite {
				wantActive, wantInactive = source, target
				if info, err := os.Stat(filepath.Join(root, "storage-location.json")); err != nil || !info.IsDir() {
					t.Fatal("migration replaced the obstructed pointer")
				}
			} else if selected, err := desktopstorage.Resolve(root); err != nil || selected != target {
				t.Fatalf("target runtime started without a committed pointer: %v", err)
			}
			if active.dir != wantActive || !active.Ready() || active.DesktopWorkspaceID() != original.DesktopWorkspaceID() {
				t.Fatal("the selected runtime did not preserve the workspace")
			}
			if _, ok := runtimeinfo.Discover(wantActive); !ok {
				t.Fatal("active workspace cannot be discovered")
			}
			if _, ok := runtimeinfo.Discover(wantInactive); ok {
				t.Fatal("inactive workspace still advertises a runtime")
			}
			client.base, client.launch = active.BaseURL(), active.LaunchToken()
			if got := client.http(t, "GET", "/projects", "", client.launch, bootstrap.TauriWindowsOrigin, "", 200); !bytes.Contains(got, []byte("P5 storage switch fixture")) {
				t.Fatal("the selected runtime lost the existing project")
			}
			if tc.obstructWrite {
				return
			}
			if err := closeStorageRuntime(active.Runtime); err != nil {
				t.Fatal(err)
			}
			restarted, _, err := startRuntime(t.Context(), root, "", "", func(string) error { return nil })
			reopened, ok := restarted.(*sidecarRuntime)
			if ok {
				t.Cleanup(func() { _ = closeStorageRuntime(reopened.Runtime) })
			}
			if err != nil {
				t.Fatal(err)
			}
			if !ok || reopened.dir != target || reopened.DesktopWorkspaceID() != original.DesktopWorkspaceID() {
				t.Fatal("restart did not select the committed target")
			}
			client.base, client.launch = reopened.BaseURL(), reopened.LaunchToken()
			if got := client.http(t, "GET", "/projects", "", client.launch, bootstrap.TauriWindowsOrigin, "", 200); !bytes.Contains(got, []byte("P5 storage switch fixture")) {
				t.Fatal("restart lost the existing project")
			}
		})
	}
}

func verifyStorageRecovery(t *testing.T, binary string) {
	t.Helper()
	steps := []desktopstorage.MigrationPhase{
		desktopstorage.MigrationSourceClosed, desktopstorage.MigrationCopied,
		desktopstorage.MigrationTargetValidated, desktopstorage.MigrationPointerCommitted, desktopstorage.MigrationCompleted,
	}
	for _, tc := range []struct {
		name       string
		steps      int
		committed  bool
		missingDB  bool
		wrongOwner bool
	}{
		{name: "prepared"},
		{name: "source closed", steps: 1},
		{name: "copied", steps: 2},
		{name: "validated before pointer change", steps: 3},
		{name: "pointer changed before journal update", steps: 3, committed: true},
		{name: "pointer and journal committed", steps: 4, committed: true},
		{name: "completed before cleanup", steps: 5, committed: true},
		{name: "committed target database missing", steps: 4, committed: true, missingDB: true},
		{name: "committed target contains another workspace", steps: 4, committed: true, wrongOwner: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("VETRA_AGENT_MAX_REQUESTS", "0")
			root, target := t.TempDir(), t.TempDir()
			progress := func(string) error { return nil }
			original, _, err := openRuntime(t.Context(), desktopBackendConfig(root), progress)
			if err != nil {
				_ = closeStorageRuntime(original)
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = closeStorageRuntime(original) })
			workspaceID := original.DesktopWorkspaceID()
			client := childProcess{base: original.BaseURL(), launch: original.LaunchToken()}
			client.http(t, "POST", "/projects", `{"name":"P5 recovery fixture"}`, client.launch, bootstrap.TauriWindowsOrigin, "", 200)
			if err := closeStorageRuntime(original); err != nil {
				t.Fatal(err)
			}
			if tc.steps >= 2 && !tc.missingDB && !tc.wrongOwner {
				if err := desktopstorage.CopyClosedWorkspace(t.Context(), root, target); err != nil {
					t.Fatal(err)
				}
			}
			if tc.wrongOwner {
				foreign, err := bootstrap.Open(t.Context(), desktopBackendConfig(target))
				if err != nil {
					t.Fatal(err)
				}
				if err := closeStorageRuntime(foreign); err != nil {
					t.Fatal(err)
				}
			}
			journal, err := desktopstorage.LockMigrationJournal(root)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = journal.Close() })
			if err := journal.Begin(root, target, workspaceID); err != nil {
				t.Fatal(err)
			}
			for _, step := range steps[:tc.steps] {
				if err := journal.Advance(step); err != nil {
					t.Fatal(err)
				}
			}
			if tc.committed {
				files, err := desktopstorage.Snapshot(root)
				if err != nil {
					t.Fatal(err)
				}
				if err := desktopstorage.SaveMigration(root, target, root, files); err != nil {
					t.Fatal(err)
				}
			}
			if err := journal.Close(); err != nil {
				t.Fatal(err)
			}
			child := startChild(t, binary, root)
			if tc.missingDB || tc.wrongOwner {
				child.send(t, hello)
				for _, want := range []string{"", "startupProgress", "startupProgress", "startupFailed"} {
					if got := child.read(t).Event; got != want {
						t.Fatalf("recovery event = %q, want %q", got, want)
					}
				}
				child.finish(t, false)
				if tc.missingDB {
					if _, err := os.Stat(filepath.Join(target, "vetra.db")); !os.IsNotExist(err) {
						t.Fatalf("recovery silently initialized a replacement database: %v", err)
					}
				}
			} else {
				child.ready(t)
				if child.workspace != workspaceID {
					t.Fatal("recovery changed the workspace identity")
				}
				if got := child.http(t, "GET", "/projects", "", child.launch, bootstrap.TauriWindowsOrigin, "", 200); !bytes.Contains(got, []byte("P5 recovery fixture")) {
					t.Fatal("recovery lost the existing project")
				}
				want, other := root, target
				if tc.committed {
					want, other = target, root
				}
				if info, ok := runtimeinfo.Discover(want); !ok || info.PID != child.cmd.Process.Pid {
					t.Fatal("recovery did not advertise the selected directory")
				}
				if _, ok := runtimeinfo.Discover(other); ok {
					t.Fatal("recovery opened both directories")
				}
				if err := child.in.Close(); err != nil {
					t.Fatal(err)
				}
				child.finish(t, true)
			}
			current, err := desktopstorage.LockMigrationJournal(root)
			if err != nil {
				t.Fatal(err)
			}
			defer current.Close()
			if current.Pending() != (tc.missingDB || tc.wrongOwner) {
				t.Fatal("recovery journal retained or cleared at the wrong time")
			}
		})
	}
}
