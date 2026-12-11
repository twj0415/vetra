package desktopstorage

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Only this owned scratch directory is disposable. Other cache files and .tmp
// files may be durable data and must still be copied and verified.
func skipScratch(root, path string, entry fs.DirEntry) bool {
	return entry.IsDir() && path == filepath.Join(root, "cache", "tmp")
}

// Walk the same durable entries when staging a copy and when computing its receipt.
func walkWorkspace(root string, visit func(path, relative string, entry fs.DirEntry) error) error {
	return filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if skipScratch(root, path, entry) {
			return filepath.SkipDir
		}
		if !entry.IsDir() && isStorageMetadata(root, path) {
			return nil
		}
		relative, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		return visit(path, relative, entry)
	})
}

func isStorageMetadata(root, path string) bool {
	if filepath.Dir(path) != root {
		return false
	}
	name := filepath.Base(path)
	return name == locationFile || name == migrationJournalFile || name == migrationJournalLock ||
		strings.HasPrefix(name, ".storage-location-") || strings.HasPrefix(name, ".storage-migration-")
}

func openMigrationFile(path string) (*os.File, error) {
	for attempt := 0; ; attempt++ {
		file, err := os.Open(path)
		if fileInUse(err) && attempt == 2 {
			return nil, fmt.Errorf("文件仍在使用中，请关闭其他 Vetra 窗口后重试: %w", err)
		}
		if err == nil || !fileInUse(err) || attempt == 2 {
			return file, err
		}
		time.Sleep(time.Duration(attempt+1) * 100 * time.Millisecond)
	}
}
