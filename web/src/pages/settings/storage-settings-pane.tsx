import { useEffect, useState } from "react";
import { App, Button, Input } from "antd";
import { FolderOpen } from "lucide-react";
import { appConfirm } from "@/components/ui/product/app-modal";
import { getDesktopStorageBinding, type DesktopStorageUsage } from "@/services/desktop-runtime";
import { flushModelConfig, getModelConfigPersistenceState } from "@/services/model-config-repository";
import { saveRemoteUserDataNow } from "@/services/local-workspace-sync";
import { recordDiagnosticEvent } from "@/services/diagnostics/client-diagnostics";
import { getErrorMessage } from "@/lib/errors";
import { SettingsHelp } from "./settings-help";

const size = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;

export function StorageSettingsPane() {
    const { message, modal } = App.useApp();
    const binding = getDesktopStorageBinding();
    const [usage, setUsage] = useState<DesktopStorageUsage>();
    const [target, setTarget] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [cleanupInterrupted, setCleanupInterrupted] = useState(false);
    const [errorSummary, ...errorDetails] = error.split("\n\n");
    useEffect(() => {
        let active = true;
        void binding
            ?.StorageSettings?.()
            .then((value) => {
                if (active) setUsage(value);
            })
            .catch(() => {
                if (active) setError("存储信息暂时无法读取，请重试");
            });
        return () => {
            active = false;
        };
    }, [binding]);
    if (!binding?.StorageSettings || !binding.MigrateStorage) return null;
    const choose = async () => {
        try {
            const path = await binding.ChooseStorageDirectory?.();
            if (path) setTarget(path);
        } catch (error) {
            message.error(getErrorMessage(error, String(error)));
        }
    };
    const migrate = async () => {
        setBusy(true);
        setError("");
        let phase = "save_workspace";
        recordDiagnosticEvent({ level: "info", category: "action", code: "storage_migration_started", message: "开始准备存储迁移" });
        try {
            await Promise.all([flushModelConfig(), saveRemoteUserDataNow()]);
            const state = getModelConfigPersistenceState();
            if (state.dirty || state.status === "error") throw new Error("模型配置尚未保存，请先解决保存错误再迁移");
            phase = "migrate_workspace";
            await binding.MigrateStorage!(target.trim());
            window.location.reload();
        } catch (error) {
            const details = getErrorMessage(error, String(error));
            recordDiagnosticEvent({ level: "error", category: "action", code: "storage_migration_failed", reason: phase, message: details });
            setError(details);
            setBusy(false);
        }
    };
    const cleanup = () =>
        appConfirm(modal, {
            title: "清理原目录",
            centered: true,
            okText: "确认并清理",
            cancelText: "取消",
            content: (
                <p className="break-words">
                    请先确认当前作品、素材和模型配置可以正常使用。清理 {usage?.previousDir} 可释放约 {size(usage?.previousBytes || 0)}；清理后无法从此目录恢复。
                </p>
            ),
            onOk: async () => {
                setBusy(true);
                setError("");
                try {
                    setUsage(await binding.CleanupPreviousStorage!());
                    setCleanupInterrupted(false);
                    message.success("原目录已清理");
                } catch (error) {
                    setCleanupInterrupted(true);
                    setError(getErrorMessage(error, String(error)));
                    // Cleanup may have removed durable copies while leaving busy scratch.
                    try {
                        setUsage(await binding.StorageSettings!());
                    } catch {
                        /* Keep the last known usage. */
                    }
                } finally {
                    setBusy(false);
                }
            },
        });
    return (
        <section className="settings-section storage-settings-block space-y-4" aria-label="本地存储">
            <div className="settings-pane-header">
                <div className="settings-heading-label"><h2>本地存储</h2><SettingsHelp label="本地存储">选择新的空文件夹后，可将现有作品和素材迁移到该目录。迁移完成后会重新载入应用。</SettingsHelp></div>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 text-sm">
                <div className="min-w-0 break-all">当前目录：{usage?.dataDir || "正在读取…"}</div>
                {usage ? (
                    <p className="shrink-0 text-foreground/60">
                        数据占用 {size(usage.usedBytes)} · 磁盘剩余 {size(usage.freeBytes)}
                    </p>
                ) : null}
            </div>
            <div className="storage-directory-row">
                <label htmlFor="storage-directory" className="text-sm">新存储目录</label>
                <Input id="storage-directory" aria-label="新存储目录" value={target} onChange={(event) => setTarget(event.target.value)} placeholder="例如 D:\vetra" disabled={busy} />
                <div className="storage-directory-actions">
                    <Button icon={<FolderOpen className="size-4" />} onClick={choose} disabled={busy}>
                        选择文件夹
                    </Button>
                    <Button type="primary" onClick={migrate} loading={busy} disabled={!usage || !target.trim() || target.trim() === usage.dataDir}>
                        {busy ? "正在迁移…" : "迁移数据"}
                    </Button>
                </div>
            </div>
            <p className="text-sm leading-6 text-foreground/60">请选择空文件夹。迁移期间请暂停操作；完成后会重新载入。原目录会保留，请确认作品和素材完整后再清理。</p>
            {error ? (
                <div role="alert" className="text-sm text-destructive break-words">
                    <p>{errorSummary}</p>
                    {errorDetails.length > 0 ? (
                        <details className="mt-2">
                            <summary className="cursor-pointer">错误详情</summary>
                            <p className="mt-2 break-all whitespace-pre-wrap">{errorDetails.join("\n\n")}</p>
                        </details>
                    ) : null}
                </div>
            ) : null}
            {usage?.previousDir ? (
                <div className="space-y-2 border-t border-border pt-4">
                    <p className="text-sm break-all">待清理的原目录：{usage.previousDir}。</p>
                    {cleanupInterrupted ? <p className="text-sm">清理未完成，原目录可能已部分清理。请保留当前存储目录。</p> : null}
                    <Button danger disabled={busy} onClick={cleanup}>
                        清理原目录，释放磁盘空间
                    </Button>
                </div>
            ) : null}
        </section>
    );
}
