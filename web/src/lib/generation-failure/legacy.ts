import { CATEGORY_COPY, type CategoryCopy, type GenerationErrorCategory } from "./catalog";
import { sanitizeDebugId } from "./sanitize";
import { persistedModerationCopy } from "../moderation-error";
import { persistedTaskConstraintCopy } from "../task-constraint-error";

/**
 * 只读兼容层：旧任务和旧画布节点没有结构化失败，只保存了我们自己生成的中文句子。
 * 这里把这些句子一次性认回分类。新数据走 tasks.failure / generationFailure，
 * 不会进入本文件；不要在这里为新的上游说法加规则（那属于 error_catalog.json）。
 */
export type LegacyClassified = { category: GenerationErrorCategory; reason?: string; action?: string; requestId?: string; taskId?: string; fromCode?: boolean; retryable?: boolean };

export const LOCAL_TASK_ADMISSION_FAILURE: CategoryCopy = {
    reason: "本地任务保存失败，尚未提交生成",
    action: "请重启应用后重试；若仍失败，请保留排查信息并联系支持",
};

export function legacyPersistedCopy(text: string): LegacyClassified | undefined {
    if (text === LOCAL_TASK_ADMISSION_FAILURE.reason || text.startsWith(`${LOCAL_TASK_ADMISSION_FAILURE.reason}。`)) {
        return { category: "local_storage", ...LOCAL_TASK_ADMISSION_FAILURE, fromCode: true, retryable: false };
    }
    if (isCanvasSaveConflictText(text)) return { category: "canvas_conflict", fromCode: true, retryable: false };
    const ids = { requestId: sanitizeDebugId(text.match(/请求 ([A-Za-z0-9._:-]{6,127})/)?.[1]), taskId: sanitizeDebugId(text.match(/任务 ([A-Za-z0-9._:-]{6,127})/)?.[1]) };
    const taskCopy = persistedTaskConstraintCopy(text);
    if (taskCopy) return { category: "invalid_params", ...taskCopy, ...ids, retryable: false };
    const moderationCopy = persistedModerationCopy(text);
    if (moderationCopy) return { ...moderationCopy, ...ids, retryable: false };
}

export function isCanvasSaveConflictText(text: string) {
    return (
        text.includes("云端画布已有更新") ||
        text.includes("已停止覆盖") ||
        text.includes("画布有版本冲突") ||
        text.includes("生成结果已保留，但画布有版本冲突") ||
        text.includes("画布有未处理的外部改动") ||
        text.startsWith(CATEGORY_COPY.canvas_conflict.reason)
    );
}

export function legacyPersistedCategory(text: string): GenerationErrorCategory | "" {
    if (text.startsWith("当前账号额度不足")) return "quota_user";
    for (const [category, copy] of Object.entries(CATEGORY_COPY) as Array<[GenerationErrorCategory, CategoryCopy]>) {
        if (category === "unknown") continue;
        if (text.startsWith(copy.reason)) return category;
    }
    if (text.includes("真人形象")) return "moderation_reference";
    if (text.includes("不支持强制工具调用")) return "invalid_params";
    if (text.startsWith("视频时长不符合模型要求")) return "invalid_params";
    if (text.includes("可能仍在服务端执行") || text.includes("请勿立即重试")) return "timeout";
    return "";
}
