import { queryGenerationTask, recoverGenerationTaskDelivery, retryGenerationTask, waitForGenerationTask, type GenerationTask } from "@/services/api/task-center";
import { assertUserScope, captureUserScope } from "@/lib/user-scope-guard";
import { generationTaskRetryBlockReason } from "@/lib/generation-task-error";
import { generationTaskNeedsDeliveryRecovery } from "@/lib/generation-task-display";

/** Retry the persisted request without rebuilding inputs from the current canvas. */
export async function retryStoredCanvasGeneration(taskId: string, signal: AbortSignal, onTaskUpdate: (task: GenerationTask) => void,
    dependencies = { queryGenerationTask, retryGenerationTask, recoverGenerationTaskDelivery, waitForGenerationTask }) {
    const expectedScope = captureUserScope();
    const check = () => { signal.throwIfAborted(); assertUserScope(expectedScope); };
    let task = await dependencies.queryGenerationTask(taskId, { signal, expectedScope });
    check();
    if (!["canvas_text", "canvas_image", "canvas_video", "canvas_audio"].includes(task.type)) throw new Error("原任务不是画布生成任务，无法按原输入重试");
    const deliveryOnly = generationTaskNeedsDeliveryRecovery(task);
    if (task.status === "failed" || task.status === "cancelled" || deliveryOnly) {
        const blockReason = !deliveryOnly && generationTaskRetryBlockReason(task);
        if (blockReason) { onTaskUpdate(task); throw new Error(blockReason); }
        try {
            task = deliveryOnly
                ? await dependencies.recoverGenerationTaskDelivery(taskId, { signal, expectedScope })
                : await dependencies.retryGenerationTask(taskId, { signal, expectedScope });
        }
        catch (cause) {
            check();
            const latest = await dependencies.queryGenerationTask(taskId, { signal, expectedScope });
            check();
            if (latest.status === "failed" || latest.status === "cancelled" || deliveryOnly && (latest.status !== "succeeded" || generationTaskNeedsDeliveryRecovery(latest) || latest.resultState === "FAILED_PERMANENT")) throw cause;
            task = latest;
        }
        check();
    }
    onTaskUpdate(task);
    return dependencies.waitForGenerationTask(task.id, { signal, expectedScope, initialTask: task, onTaskUpdate });
}

