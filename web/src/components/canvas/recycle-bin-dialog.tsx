import { Button } from "antd";
import { useEffect, useMemo, useState } from "react";
import { RotateCcw, Trash2, X } from "lucide-react";

import { CanvasCoverPlaceholder, ProjectPreview } from "@/components/canvas/canvas-project-card";
import { AppModal } from "@/components/ui/product/app-modal";
import { cn } from "@/lib/utils";
import { getErrorMessage } from "@/lib/errors";
import { restoreWorkspaceCanvasProject } from "@/services/workspace-project-repository";
import { flushCanvasStorePersistence } from "@/stores/canvas/use-canvas-store";
import { useCanvasHistoryStore } from "@/stores/canvas/use-canvas-history-store";
import { DEFAULT_NAMES } from "@/constants/default-names";

export function RecycleBinDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
    const deletedProjects = useCanvasHistoryStore((state) => state.deletedProjects);
    const removeDeletedItem = useCanvasHistoryStore((state) => state.removeDeletedHistoryItem);
    const [selectedDeleted, setSelectedDeleted] = useState<string[]>([]);
    const [deleteConfirmationOpen, setDeleteConfirmationOpen] = useState(false);
    const [restoring, setRestoring] = useState(false);
    const [restoreError, setRestoreError] = useState("");

    const allDeletedProjectIds = useMemo(() => deletedProjects.map((project) => project.id), [deletedProjects]);
    const allDeletedSelected = allDeletedProjectIds.length > 0 && allDeletedProjectIds.every((id) => selectedDeleted.includes(id));

    useEffect(() => {
        if (!open) return;
        setSelectedDeleted([]);
        setDeleteConfirmationOpen(false);
        setRestoreError("");
    }, [open]);

    if (!open || typeof document === "undefined") return null;

    // 删除已经删掉了后端画布：恢复必须先写回后端，成功的才移出回收站，失败的保留并说明原因。
    const restoreSelectedProjects = async () => {
        if (restoring) return;
        setRestoring(true);
        setRestoreError("");
        const failed: string[] = [];
        let firstError = "";
        try {
            for (const id of selectedDeleted) {
                const item = deletedProjects.find((entry) => entry.id === id);
                if (!item?.project) {
                    failed.push(id);
                    firstError ||= `「${item?.title || "未命名作品"}」缺少画布快照，无法恢复`;
                    continue;
                }
                try {
                    await restoreWorkspaceCanvasProject(item.project);
                    removeDeletedItem(id);
                } catch (error) {
                    failed.push(id);
                    firstError ||= `「${item.title || "未命名作品"}」没有恢复：${getErrorMessage(error, "请稍后重试")}`;
                }
            }
            await flushCanvasStorePersistence().catch((error) => console.error("回收站恢复后本地缓存写入失败", error));
        } finally {
            setSelectedDeleted(failed);
            setRestoreError(failed.length ? (failed.length > 1 ? `${firstError}；另有 ${failed.length - 1} 项未恢复` : firstError) : "");
            setRestoring(false);
        }
    };

    const permanentlyDeleteProjects = (ids: string[]) => {
        ids.forEach(removeDeletedItem);
        setSelectedDeleted((current) => current.filter((id) => !ids.includes(id)));
    };

    return (
        <>
            <AppModal open={open} onCancel={onClose} footer={null} closable={false} keyboard={!deleteConfirmationOpen} maskClosable={!deleteConfirmationOpen} width={760} flush title={null} aria-labelledby="recycle-bin-title">
            <section className="recycle-bin-dialog">
                <header className="recycle-bin-header">
                    <h2 id="recycle-bin-title">回收站</h2>
                    <button type="button" className="recycle-bin-close product-icon-button" aria-label="关闭回收站" onClick={onClose}>
                        <X />
                    </button>
                </header>

                <div className="recycle-bin-viewport">
                    {deletedProjects.length === 0 ? (
                        <div className="recycle-bin-empty">回收站是空的</div>
                    ) : (
                        <div className="recycle-bin-list">
                            {deletedProjects.map((item) => {
                                const checked = selectedDeleted.includes(item.id);
                                return (
                                    <article key={`${item.id}-${item.deletedAt}`} className={cn("recycle-bin-card", checked && "is-selected")}>
                                        <label className="recycle-bin-checkbox">
                                            <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={(event) => setSelectedDeleted((current) => (event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id)))}
                                                aria-label={`选择 ${item.title || DEFAULT_NAMES.project}`}
                                            />
                                        </label>
                                        <div className="recycle-bin-preview" aria-hidden="true">{item.project ? <ProjectPreview project={item.project} emptyVariant="collection" /> : <CanvasCoverPlaceholder />}</div>
                                        <div className="recycle-bin-card-body">
                                            <h3>{item.title || DEFAULT_NAMES.project}</h3>
                                            <time dateTime={item.deletedAt || item.updatedAt}>删除于 {formatTimelineDate(item.deletedAt || item.updatedAt)}</time>
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    )}
                </div>

                <footer className="recycle-bin-footer">
                    <label className="recycle-bin-select-all">
                        <input type="checkbox" aria-label="全选回收站作品" disabled={!allDeletedProjectIds.length} checked={allDeletedSelected} onChange={(event) => setSelectedDeleted(event.target.checked ? allDeletedProjectIds : [])} />
                        <span>全选</span>
                        {selectedDeleted.length ? <span className="recycle-bin-selected-count">已选择 {selectedDeleted.length} 项</span> : null}
                    </label>
                    {restoreError ? <p className="recycle-bin-error" role="alert">{restoreError}</p> : null}
                    <div className="recycle-bin-actions">
                        <Button danger disabled={!selectedDeleted.length || restoring} icon={<Trash2 className="size-4" />} onClick={() => setDeleteConfirmationOpen(true)}>
                            彻底删除
                        </Button>
                        <Button disabled={!selectedDeleted.length} loading={restoring} icon={<RotateCcw className="size-4" />} onClick={() => void restoreSelectedProjects()} aria-label="恢复到作品列表">
                            恢复
                        </Button>
                    </div>
                </footer>

            </section>
            </AppModal>
            <AppModal open={deleteConfirmationOpen} onCancel={() => setDeleteConfirmationOpen(false)} title="确认彻底删除？" width={480} okText="确认删除" cancelText="取消" okButtonProps={{ danger: true }} onOk={() => {
                permanentlyDeleteProjects(selectedDeleted);
                setDeleteConfirmationOpen(false);
            }}>
                <p>将永久删除已选择的 {selectedDeleted.length} 个作品，删除后无法恢复。</p>
            </AppModal>
        </>
    );
}

function formatTimelineDate(isoString: string) {
    if (!isoString) return "--";
    const date = new Date(isoString);
    if (!Number.isFinite(date.getTime())) return "--";
    return `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
