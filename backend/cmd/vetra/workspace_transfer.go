package main

import (
	"context"
	"errors"
	"flag"
	"os"
	"os/signal"

	"infinite-canvas/backend/internal/desktopstorage"
	"infinite-canvas/backend/internal/runtimeinfo"
)

func runWorkspaceTransfer(args []string) error {
	usage := &cliError{code: exitUsage, reason: "invalid_workspace_transfer_args", msg: "请指定 workspace-transfer export|cleanup|restore|extract-resource|extract-collection 和对应参数，详见 vetra --help"}
	if len(args) == 0 {
		return usage
	}
	action := args[0]
	switch action {
	case "export", "cleanup", "restore", "extract-resource", "extract-collection":
	default:
		return usage
	}
	flags := flag.NewFlagSet("workspace-transfer "+action, flag.ContinueOnError)
	file := flags.String("archive", "", "工作区外的 ZIP 恢复归档绝对路径")
	id := flags.String("snapshot-id", "", "已完成迁移的快照标识，用于清理或恢复")
	resourceID := flags.String("resource-id", "", "需要从快照取回的资源 ID")
	collection := flags.String("collection", "", "需要从快照取回的集合名称")
	output := flags.String("output", "", "工作区外的输出文件绝对路径")
	flags.Bool("json", false, "输出 JSON")
	if err := flags.Parse(args[1:]); err != nil {
		return flagError(err)
	}
	if *file == "" || flags.NArg() != 0 || (action != "export") != (*id != "") {
		return usage
	}
	if (action == "extract-resource") != (*resourceID != "") || (action == "extract-collection") != (*collection != "") ||
		(action == "extract-resource" || action == "extract-collection") != (*output != "") {
		return usage
	}
	root, err := desktopstorage.DefaultRoot()
	if err != nil {
		return err
	}
	if _, err := os.Stat(root); err != nil {
		return err
	}
	journal, err := desktopstorage.LockMigrationJournal(root)
	if err != nil {
		return err
	}
	defer journal.Close()
	if journal.Pending() {
		return &cliError{code: exitConflict, reason: "storage_migration_pending", msg: "目录迁移等待恢复，请先打开 Vetra 完成恢复，再退出应用"}
	}
	dir, err := journal.Resolve()
	if err != nil {
		return err
	}
	lock, err := runtimeinfo.LockWorkspace(dir)
	if err != nil {
		return err
	}
	defer lock.Close()
	location, err := desktopstorage.MigrationLocation(root, dir)
	if err != nil {
		return err
	}
	path, err := desktopstorage.RecoveryArchivePath(dir, location.PreviousDir, *file)
	if err != nil {
		return err
	}
	recovery, err := desktopstorage.OpenBrowserRecovery(dir)
	if err != nil {
		return err
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt)
	defer cancel()
	if action == "extract-collection" {
		result, err := recovery.ExtractCollection(ctx, path, location.PreviousDir, *output, *id, *collection)
		if errors.Is(err, os.ErrNotExist) {
			return &cliError{code: exitNotFound, reason: "collection_or_archive_missing", msg: "未找到归档、导入回执、输出目录或指定的集合"}
		}
		if err != nil {
			return err
		}
		return emitJSON(result)
	}
	if action == "extract-resource" {
		result, err := recovery.ExtractResource(ctx, path, location.PreviousDir, *output, *id, *resourceID)
		if errors.Is(err, os.ErrNotExist) {
			return &cliError{code: exitNotFound, reason: "resource_or_archive_missing", msg: "未找到归档、导入回执、输出目录或指定的缓存资源"}
		}
		if err != nil {
			return err
		}
		return emitJSON(result)
	}
	if action == "export" {
		receipt, err := recovery.Export(ctx, path)
		if errors.Is(err, os.ErrNotExist) {
			return &cliError{code: exitNotFound, reason: "snapshot_or_archive_path_missing", msg: "未找到迁移快照或归档目标目录"}
		}
		if err != nil {
			return err
		}
		return emitJSON(receipt)
	}
	if action == "restore" {
		receipt, err := recovery.Restore(ctx, path, *id)
		if err != nil {
			return err
		}
		return emitJSON(receipt)
	}
	if err := recovery.Cleanup(ctx, path, *id); err != nil {
		return err
	}
	return emitJSON(map[string]any{"snapshotId": *id, "cleaned": true})
}
