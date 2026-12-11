import { formatBytes } from "@/lib/image-utils";
import type { GenerationTask, GenerationTaskDeliveryProgress } from "@/services/api/task-center";

export type GenerationDeliveryProgressView = { title: string; percent: number | null; detail: string };

function sizeLabel(bytes: number) {
    return formatBytes(bytes) || "0 B";
}

// Backend stage while a finished video result is being fetched (set by the
// generation download loop before any bytes arrive).
export const GENERATION_RESULT_FETCH_STAGE = "正在取回生成结果";

type TaskDelivery = Pick<GenerationTask, "resultState" | "stage" | "outputs" | "delivery">;

export function generationTaskDeliveryOutputs(task: TaskDelivery): GenerationTaskDeliveryProgress[] {
    // Durable completion and explicit stops take precedence over transient byte progress.
    if (task.resultState === "READY" || task.resultState === "FAILED_PERMANENT" || task.stage === "delivery_paused" || task.stage === "delivery_timed_out") return [];
    const saved = new Set(task.outputs?.filter(output => output.materializedAssetId).map(output => output.outputIndex));
    return task.delivery?.outputs.filter(output => !saved.has(output.outputIndex)) || [];
}

export function generationTaskPendingDelivery(task: TaskDelivery) {
    if (task.resultState === "READY" || task.resultState === "FAILED_PERMANENT" || task.stage === "delivery_paused" || task.stage === "delivery_timed_out") return false;
    return task.resultState === "PENDING_MATERIALIZATION" || task.resultState === "MATERIALIZING" || generationTaskDeliveryOutputs(task).length > 0;
}

export function generationTaskFetchingResult(task: { status: string; stage?: string }, hasDelivery: boolean) {
    return hasDelivery || task.status === "succeeded" || (task.status === "running" && task.stage === GENERATION_RESULT_FETCH_STAGE);
}

export function generationDeliveryProgressView(progress: GenerationTaskDeliveryProgress): GenerationDeliveryProgressView {
    if (progress.state === "waiting") return { title: "正在取回结果", percent: null, detail: "等待结果就绪" };
    const downloaded = Math.max(0, progress.downloadedBytes);
    const known = progress.totalBytes > 0;
    const percent = known ? Math.min(100, Math.floor((downloaded * 100) / progress.totalBytes)) : null;
    const size = known ? `${sizeLabel(downloaded)} / ${sizeLabel(progress.totalBytes)}` : sizeLabel(downloaded);
    const retrying = progress.state === "retrying";
    return {
        title: retrying ? "下载中断，正在重试" : "正在取回结果",
        percent,
        detail: [size, retrying || progress.bytesPerSecond <= 0 ? "" : `${sizeLabel(progress.bytesPerSecond)}/s`].filter(Boolean).join(" · "),
    };
}
