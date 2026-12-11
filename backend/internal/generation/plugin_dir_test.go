package generation

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/protocol"
)

func TestOfficialPluginPackageCandidatesPreferExecutableSibling(t *testing.T) {
	exe := filepath.Join(string(filepath.Separator), "opt", "vetra", "vetra.exe")
	cwd := filepath.Join(string(filepath.Separator), "Users", "someone", "Downloads")
	candidates := OfficialPluginPackageCandidates(exe, cwd)
	exeDir := filepath.Dir(exe)
	sibling := filepath.Join(exeDir, "plugin-packages")
	macResources := filepath.Join(exeDir, "..", "Resources", "plugin-packages")
	cwdPlugins := filepath.Join(cwd, "plugin-packages")
	if len(candidates) == 0 || candidates[0] != sibling {
		t.Fatalf("executable sibling %q must be the first candidate in %#v", sibling, candidates)
	}
	if indexOfPath(candidates, macResources) < 0 {
		t.Fatalf("missing macOS Resources %q in %#v", macResources, candidates)
	}
	if indexOfPath(candidates, macResources) > indexOfPath(candidates, cwdPlugins) {
		t.Fatalf("executable-relative paths must be searched before cwd: %#v", candidates)
	}
}

func TestResolveOfficialPluginPackageDirUsesExecutableSiblingWithoutRepoCwd(t *testing.T) {
	root := t.TempDir()
	exeDir := filepath.Join(root, "release")
	sibling := filepath.Join(exeDir, "plugin-packages")
	cwd := filepath.Join(root, "unrelated-cwd")
	mustMkdir(t, sibling)
	mustMkdir(t, cwd)
	mustWritePluginPackageEntry(t, sibling)

	got, err := resolveOfficialPluginPackageDir(OfficialPluginPackageCandidates(filepath.Join(exeDir, "vetra.exe"), cwd))
	if err != nil {
		t.Fatal(err)
	}
	if got != sibling {
		t.Fatalf("resolveOfficialPluginPackageDir() = %q, want executable sibling %q", got, sibling)
	}
}

func TestResolveOfficialPluginPackageDirUsesMacResourcesWhenSiblingMissing(t *testing.T) {
	root := t.TempDir()
	exeDir := filepath.Join(root, "vetra.app", "Contents", "MacOS")
	resources := filepath.Join(exeDir, "..", "Resources", "plugin-packages")
	cwd := filepath.Join(root, "unrelated-cwd")
	mustMkdir(t, exeDir)
	mustMkdir(t, resources)
	mustMkdir(t, cwd)
	mustWritePluginPackageEntry(t, resources)

	got, err := resolveOfficialPluginPackageDir(OfficialPluginPackageCandidates(filepath.Join(exeDir, "vetra"), cwd))
	if err != nil {
		t.Fatal(err)
	}
	if got != resources {
		t.Fatalf("resolveOfficialPluginPackageDir() = %q, want macOS Resources %q", got, resources)
	}
}

func TestOfficialPluginPackageDirHonorsConfiguredDirectory(t *testing.T) {
	configured := t.TempDir()
	mustWritePluginPackageEntry(t, configured)
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", configured)
	got, err := OfficialPluginPackageDir()
	if err != nil {
		t.Fatal(err)
	}
	if got != configured {
		t.Fatalf("OfficialPluginPackageDir() = %q, want %q", got, configured)
	}
}

func TestOfficialPluginPackageDirRejectsConfiguredFile(t *testing.T) {
	file, err := os.CreateTemp(t.TempDir(), "not-a-dir")
	if err != nil {
		t.Fatal(err)
	}
	_ = file.Close()
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", file.Name())
	_, err = OfficialPluginPackageDir()
	if err == nil || !strings.Contains(err.Error(), "CANVAS_OFFICIAL_PLUGIN_DIR") {
		t.Fatalf("expected configured-directory error, got %v", err)
	}
}

func TestResolveOfficialPluginPackageDirSkipsDirectoriesWithoutCurrentPackages(t *testing.T) {
	for _, filename := range []string{"", "old.vtstudio-plugin", "old.legacy-plugin", "directory" + protocol.PluginPackageExtension} {
		t.Run(filename, func(t *testing.T) {
			stale := t.TempDir()
			current := t.TempDir()
			if filename != "" {
				path := filepath.Join(stale, filename)
				if strings.HasPrefix(filename, "directory") {
					mustMkdir(t, path)
				} else if err := os.WriteFile(path, nil, 0o600); err != nil {
					t.Fatal(err)
				}
			}
			mustWritePluginPackageEntry(t, current)
			got, err := resolveOfficialPluginPackageDir([]string{stale, current})
			if err != nil || got != current {
				t.Fatalf("resolveOfficialPluginPackageDir() = %q, %v; want %q", got, err, current)
			}
		})
	}
}

func TestResolveOfficialPluginPackageDirRejectsMissingPackages(t *testing.T) {
	got, err := resolveOfficialPluginPackageDir([]string{t.TempDir()})
	if got != "" || err == nil || !strings.Contains(err.Error(), protocol.PluginPackageExtension) {
		t.Fatalf("expected missing package error, got %q, %v", got, err)
	}
}

func TestOfficialPluginPackageDirRejectsConfiguredDirectoryWithoutPackages(t *testing.T) {
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", t.TempDir())
	got, err := OfficialPluginPackageDir()
	if got != "" || err == nil || !strings.Contains(err.Error(), "CANVAS_OFFICIAL_PLUGIN_DIR") {
		t.Fatalf("expected configured-directory error, got %q, %v", got, err)
	}
}

func mustWritePluginPackageEntry(t *testing.T, directory string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(directory, "test"+protocol.PluginPackageExtension), nil, 0o600); err != nil {
		t.Fatal(err)
	}
}

func mustMkdir(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(path, 0o755); err != nil {
		t.Fatal(err)
	}
}

func indexOfPath(values []string, want string) int {
	for index, value := range values {
		if value == want {
			return index
		}
	}
	return -1
}
