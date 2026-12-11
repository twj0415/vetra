package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"infinite-canvas/backend/internal/bootstrap"
	"infinite-canvas/backend/internal/desktopcontrol"
	"infinite-canvas/backend/internal/desktopstorage"
	"infinite-canvas/backend/internal/runtimeinfo"
)

func (r *sidecarRuntime) StorageUsage() (desktopstorage.Usage, error) {
	usage, err := desktopstorage.Inspect(r.dir)
	if err != nil {
		return usage, err
	}
	location, err := desktopstorage.MigrationLocation(r.root, r.dir)
	if err != nil {
		return usage, err
	}
	if location.PreviousDir != "" && len(location.PreviousFiles) != 0 && r.checkFixturePath(location.PreviousDir, true) == nil {
		if previous, err := desktopstorage.Inspect(location.PreviousDir); err == nil {
			usage.PreviousDir, usage.PreviousBytes = location.PreviousDir, previous.UsedBytes
		}
	}
	return usage, nil
}

func (r *sidecarRuntime) CleanupStorage() error {
	release, ok := r.TryLockReferenceStorage()
	if !ok {
		return errors.New("存储操作正在进行，请等待完成")
	}
	defer release()
	if !r.Ready() {
		return errors.New("当前工作区尚未就绪，暂不清理原目录")
	}
	journal, err := desktopstorage.LockMigrationJournal(r.root)
	if err != nil {
		return err
	}
	defer journal.Close()
	if journal.Pending() {
		return errors.New("存储迁移尚未完成恢复，暂不清理原目录")
	}
	return desktopstorage.CleanupPrevious(r.root, r.dir, func(path string) (*os.File, error) {
		if err := r.checkFixturePath(path, true); err != nil {
			return nil, err
		}
		return runtimeinfo.LockWorkspace(path)
	})
}

func (r *sidecarRuntime) MigrateStorage(parent context.Context, target string) desktopcontrol.StorageSwitch {
	return r.migrateStorage(parent, target, nil)
}

const storagePointerWritten = "pointerWritten"

func (r *sidecarRuntime) migrateStorage(parent context.Context, target string, checkpoint func(string)) desktopcontrol.StorageSwitch {
	ctx, cancelMigration := context.WithTimeout(parent, 30*time.Minute)
	defer cancelMigration()
	reached := func(step string) {
		if checkpoint != nil {
			checkpoint(step)
		}
	}
	unchanged := func(err error) desktopcontrol.StorageSwitch { return desktopcontrol.StorageSwitch{Err: err} }
	release, ok := r.TryLockReferenceStorage()
	if !ok {
		return unchanged(errors.New("工作区正在上传或测试参考素材，请稍后迁移"))
	}
	defer release()
	target = strings.TrimSpace(target)
	if !filepath.IsAbs(target) || filepath.Dir(filepath.Clean(target)) == filepath.Clean(target) {
		return unchanged(errors.New("请选择磁盘中的文件夹，例如 D:\\vetra"))
	}
	if err := r.checkFixturePath(target, false); err != nil {
		return unchanged(err)
	}
	journal, err := desktopstorage.LockMigrationJournal(r.root)
	if err != nil {
		return unchanged(err)
	}
	defer journal.Close()
	// The isolated sidecar is stored beside the fixture directories, not installed there.
	if r.fixtureTargets == "" {
		exe, err := os.Executable()
		if err != nil {
			return unchanged(err)
		}
		overlaps, err := desktopstorage.Overlaps(filepath.Dir(exe), target)
		if err != nil {
			return unchanged(err)
		}
		if overlaps {
			return unchanged(errors.New("数据目录不能使用程序安装目录"))
		}
	}
	target, err = desktopstorage.Validate(r.dir, target)
	if err != nil {
		return unchanged(err)
	}
	if err := r.checkFixturePath(target, false); err != nil {
		return unchanged(err)
	}
	cfg := r.backendConfig(target)
	cfg.ExpectedWorkspaceID = r.DesktopWorkspaceID()
	destination, err := bootstrap.LockStorageMigrationTarget(cfg)
	if err != nil {
		return unchanged(fmt.Errorf("无法锁定目标工作区：%w", err))
	}
	defer destination.Close()
	if err := journal.Begin(r.dir, target, cfg.ExpectedWorkspaceID); err != nil {
		return unchanged(err)
	}
	reached(string(desktopstorage.MigrationPrepared))
	prepare, cancel := context.WithTimeout(ctx, 10*time.Second)
	resume, err := r.PrepareStorageMigration(prepare)
	cancel()
	if err != nil {
		clearMigrationJournal(journal)
		return unchanged(err)
	}
	defer resume()
	shutdown, cancelShutdown := context.WithTimeout(context.Background(), desktopcontrol.ShutdownTimeout)
	source, err := r.CloseForStorageMigration(shutdown)
	cancelShutdown()
	if err != nil {
		return desktopcontrol.StorageSwitch{Unavailable: true, Err: fmt.Errorf("迁移未开始，原数据仍在原目录。工作区未能完整关闭，请重启 Vetra 后重试\n\n%w", err)}
	}
	defer source.Close()
	noProgress := func(string) error { return nil }
	restore := func(cause error) desktopcontrol.StorageSwitch {
		rollback, cancelRollback := context.WithTimeout(parent, time.Minute)
		defer cancelRollback()
		old, err := source.Open(rollback)
		if err == nil {
			_, err = activateDesktopBackend(rollback, old, noProgress)
		}
		if err != nil {
			return desktopcontrol.StorageSwitch{Unavailable: true, Err: fmt.Errorf("迁移未完成，原数据已保留，但工作区未能重新打开。请重启 Vetra\n\n%w", errors.Join(cause, err, closeStorageRuntime(old)))}
		}
		clearMigrationJournal(journal)
		return desktopcontrol.StorageSwitch{Runtime: r.withBackend(old, r.dir), Err: fmt.Errorf("迁移未完成，已恢复原工作区，存储目录未更改。请查看错误详情\n\n%w", cause)}
	}
	if err := journal.Advance(desktopstorage.MigrationSourceClosed); err != nil {
		return restore(err)
	}
	reached(string(desktopstorage.MigrationSourceClosed))
	files, err := desktopstorage.Snapshot(r.dir)
	if err != nil {
		return restore(err)
	}
	if err := desktopstorage.CopyClosedWorkspace(ctx, r.dir, target); err != nil {
		return restore(fmt.Errorf("迁移失败，原数据已保留: %w", err))
	}
	if err := journal.Advance(desktopstorage.MigrationCopied); err != nil {
		return restore(err)
	}
	reached(string(desktopstorage.MigrationCopied))
	for _, dir := range []string{r.dir, target} {
		if err := desktopstorage.VerifySnapshot(dir, files, false); err != nil {
			return restore(err)
		}
	}
	next, err := destination.Open(ctx)
	if err != nil {
		return restore(fmt.Errorf("新目录无法打开，继续使用原目录: %w", err))
	}
	err = journal.Advance(desktopstorage.MigrationTargetValidated)
	if err == nil {
		reached(string(desktopstorage.MigrationTargetValidated))
		err = ctx.Err()
	}
	if err == nil {
		err = desktopstorage.SaveMigration(r.root, target, r.dir, files)
	}
	if err != nil {
		return restore(fmt.Errorf("存储目录设置未保存，继续使用原目录: %w", errors.Join(err, closeStorageRuntime(next))))
	}
	reached(storagePointerWritten)
	journalErr := journal.Advance(desktopstorage.MigrationPointerCommitted)
	if journalErr == nil {
		reached(string(desktopstorage.MigrationPointerCommitted))
	}
	// Only the committed workspace can listen, publish discovery, and start workers.
	if _, err := activateDesktopBackend(ctx, next, noProgress); err != nil {
		return desktopcontrol.StorageSwitch{Unavailable: true, Err: fmt.Errorf("已切换存储目录，但新工作区未能启动。请重启 Vetra 从新目录恢复，原目录已保留\n\n%w", errors.Join(err, closeStorageRuntime(next)))}
	}
	if journalErr == nil {
		journalErr = journal.Advance(desktopstorage.MigrationCompleted)
	}
	if journalErr == nil {
		reached(string(desktopstorage.MigrationCompleted))
		clearMigrationJournal(journal)
	} else {
		log.Print("工作区已切换，存储迁移日志将在下次启动时核对")
	}
	return desktopcontrol.StorageSwitch{Runtime: r.withBackend(next, target)}
}

func closeStorageRuntime(runtime *bootstrap.Runtime) error {
	ctx, cancel := context.WithTimeout(context.Background(), desktopcontrol.ShutdownTimeout)
	defer cancel()
	return runtime.Close(ctx)
}

func checkFixtureScope(root, targets string) error {
	if root == "" || filepath.Base(root) != "workspace" || filepath.Dir(root) != filepath.Dir(targets) || filepath.Base(targets) != "storage-targets" {
		return errors.New("invalid isolated storage scope")
	}
	if marker, err := os.Lstat(filepath.Join(filepath.Dir(root), ".vetra-p2-fixture")); err != nil || !marker.Mode().IsRegular() {
		return errors.New("invalid isolated storage scope")
	}
	for _, path := range []string{root, targets} {
		canonical, err := filepath.EvalSymlinks(path)
		info, statErr := os.Stat(path)
		if err != nil || statErr != nil || !info.IsDir() || !strings.EqualFold(path, canonical) {
			return errors.New("invalid isolated storage scope")
		}
	}
	return nil
}

func (r *sidecarRuntime) checkFixturePath(path string, allowRoot bool) error {
	if r.fixtureTargets == "" {
		return nil
	}
	path = filepath.Clean(path)
	if err := checkFixtureScope(r.root, r.fixtureTargets); err != nil {
		return err
	}
	if allowRoot && strings.EqualFold(path, r.root) {
		return nil
	}
	rel, err := filepath.Rel(r.fixtureTargets, path)
	if err == nil && filepath.IsLocal(rel) && rel != "." {
		// Check the deepest existing ancestor before Validate can mkdir or probe.
		for ancestor := path; ; ancestor = filepath.Dir(ancestor) {
			info, err := os.Lstat(ancestor)
			if err == nil {
				actual, resolveErr := filepath.EvalSymlinks(ancestor)
				if info.IsDir() && resolveErr == nil && strings.EqualFold(actual, ancestor) {
					return nil
				}
				break
			}
			if !errors.Is(err, os.ErrNotExist) || strings.EqualFold(ancestor, r.fixtureTargets) {
				break
			}
		}
	}
	return errors.New("测试版只能使用隔离测试目录作为迁移目标")
}
