import {
    batchPromptForRow,
    batchReferenceColumns,
    batchReferenceMentionToken,
} from "@/lib/canvas/canvas-batch-table";
import type { CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import type {
    CanvasBatchRow,
    CanvasBatchTableData,
    CanvasGenerationBatchItem,
    CanvasNodeData,
} from "@/types/canvas";

export type RowStatusTone = "success" | "error" | "loading" | "idle";
export type RowStatus = { label: string; tone: RowStatusTone; loading: boolean; retryable: boolean };

export function batchRowMentionReferences(
    row: CanvasBatchRow,
    columns: ReturnType<typeof batchReferenceColumns>,
    nodeById: Map<string, CanvasNodeData>,
): CanvasResourceReference[] {
    return columns.flatMap((column, index) => {
        const source = nodeById.get(row.inputNodeIds[index]);
        if (!source) return [];
        return [{
            id: `${row.id}:${column.id}:${source.id}`,
            nodeId: source.id,
            kind: "image" as const,
            label: `参考图${index + 1}`,
            title: `${column.label} · ${source.title || "图片"}`,
            previewUrl: source.metadata?.previewContent || source.metadata?.content,
            storageKey: source.metadata?.storageKey,
            active: true,
            sourceType: source.type,
            mentionToken: batchReferenceMentionToken(index),
        }];
    });
}

export function rowReady(
    row: CanvasBatchRow,
    table: CanvasBatchTableData,
    nodeById: Map<string, CanvasNodeData>,
): boolean {
    if (!row.enabled || !batchPromptForRow(table, row).trim()) return false;
    const inputNodeIds = row.inputNodeIds.filter(Boolean);
    if (table.operation === "try_on" && inputNodeIds.length < 2) return false;
    if (!inputNodeIds.length) return false;
    return inputNodeIds.every((id) => hasNodeMedia(nodeById.get(id)));
}

export function hasNodeMedia(node?: CanvasNodeData): boolean {
    return Boolean(node?.metadata?.content || node?.metadata?.storageKey);
}

export function rowStatus(
    item: CanvasGenerationBatchItem | undefined,
    output: CanvasNodeData | undefined,
): RowStatus {
    if (hasNodeMedia(output)) return { label: "生成完成", tone: "success", loading: false, retryable: false };
    if (item?.status === "failed") return { label: item.errorDetails || "生成失败", tone: "error", loading: false, retryable: true };
    if (item?.status === "cancelled") return { label: "已停止", tone: "error", loading: false, retryable: false };
    if (item && ["waiting", "submitting", "queued", "running"].includes(item.status)) {
        const label = item.status === "waiting"
            ? "等待中"
            : item.status === "submitting"
                ? "正在提交"
                : item.status === "queued"
                    ? "已排队"
                    : "生成中";
        return { label, tone: "loading", loading: true, retryable: false };
    }
    if (output?.metadata?.status === "error") {
        return { label: output.metadata.errorDetails || "生成失败", tone: "error", loading: false, retryable: false };
    }
    return { label: "待生成", tone: "idle", loading: false, retryable: false };
}
