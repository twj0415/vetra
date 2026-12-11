import { explainGenerationError, explainStoredFailure } from "@/lib/generation-error";
import type { CanvasNodeData } from "@/types/canvas";

export function canvasNodeFailureExplanation(node: CanvasNodeData) {
    const context = { taskId: node.metadata?.taskId, model: node.metadata?.model, createdAt: node.metadata?.taskCreatedAt, stage: node.metadata?.taskStage };
    // 后端已保存结构化失败时直接用它；画布本地的结果放回失败（generationErrorCode）仍优先。
    const stored = node.metadata?.generationFailure || (!node.metadata?.generationErrorCode ? node.metadata?.taskFailure : undefined);
    const explanation = stored ? explainStoredFailure(stored, context) : explainGenerationError({ code: node.metadata?.generationErrorCode || node.metadata?.taskErrorCode, message: node.metadata?.errorDetails }, context);
    // This action opens saved history; it must never dispatch another generation.
    if (explanation.category === "result_target_unavailable") return { ...explanation, blockManualRetry: false };
    return explanation;
}
