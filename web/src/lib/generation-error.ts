import { isLocalRuntimeMode } from "@/lib/runtime-mode";
import { moderationErrorCopy, persistedModerationCopy } from "./moderation-error";
import { vodImageErrorCopy } from "./vod-image-error";
import { taskConstraintCopy, persistedTaskConstraintCopy } from "./task-constraint-error";
import { getErrorMessage } from "@/lib/errors";
import { withoutKeywords, CONTENT_MODERATION_ERROR_CODE, CATALOG_CATEGORIES, CATALOG_CODES, CATALOG_FALLBACK, CATEGORY_COPY, PROVIDER_CODE_CATEGORIES, GENERATION_ERROR_CATEGORIES, catalogGenericCode, isModerationCategory, keywordCategory, normalizeCode, retryableCategory, type CategoryCopy, type GenerationErrorCategory } from "./generation-failure/catalog";
import { DEFAULT_GENERATION_ERROR_MESSAGE, HTML_BODY, debugIdLine, joinSentences, sanitizeDebugId, sanitizeProviderCode, sanitizeProviderText } from "./generation-failure/sanitize";
import type { GenerationFailureContext, GenerationFailureExplanation, GenerationFailureMetadata, TaskFailure } from "./generation-failure/types";
import { LOCAL_TASK_ADMISSION_FAILURE, isCanvasSaveConflictText, legacyPersistedCategory, legacyPersistedCopy } from "./generation-failure/legacy";

// 对外入口保持不变；分类字典、脱敏、类型和排查信息分别在 generation-failure/ 下。
export { GENERATION_ERROR_CATEGORIES, type GenerationErrorCategory } from "./generation-failure/catalog";
export type { GenerationFailureContext, GenerationFailureDiagnostics, GenerationFailureExplanation, GenerationFailureMetadata, TaskFailure } from "./generation-failure/types";
export { formatGenerationDiagnostics, formatGenerationDiagnosticTimestamp, generationDiagnosticSections, sanitizeGenerationDiagnosticText, type GenerationDiagnosticSection } from "./generation-failure/diagnostics";

export { CONTENT_MODERATION_ERROR_CODE } from "./generation-failure/catalog";

/**
 * 直接从结构化失败生成说明，不解析任何文本。分类不在字典里时按 unknown 处理；
 * 只凭状态码判断的拒绝用兜底文案。重试保护与 explainGenerationError 保持一致。
 */
export function explainStoredFailure(stored: TaskFailure, context: GenerationFailureContext = {}): GenerationFailureExplanation {
    const category = (Object.hasOwn(CATALOG_CATEGORIES, stored.category) ? stored.category : "unknown") as GenerationErrorCategory;
    const fallback = !stored.reason && stored.basis === "status" && category === "invalid_params";
    const providerCode = sanitizeProviderCode(stored.providerCode || "");
    const copy = explanationCopy({ category, providerCode, ...(fallback ? CATALOG_FALLBACK : { reason: stored.reason, action: stored.action }) });
    const policy = (stored.policyCategory && Object.hasOwn(CATALOG_CATEGORIES, stored.policyCategory) ? stored.policyCategory : category) as GenerationErrorCategory;
    const uncertain = Boolean(stored.uncertain) || context.stage === "submission_unknown" || policy === "submission_uncertain" || policy === "download_failed";
    const moderation = isModerationCategory(category);
    const preparation = Object.hasOwn(REFERENCE_PREPARATION_COPY, providerCode) && stored.basis === "local";
    const blockAutomaticRetry = uncertain || moderation || preparation || !CATALOG_CATEGORIES[policy]?.autoRetry;
    const requestId = sanitizeDebugId(stored.requestId || context.providerRequestId) || undefined;
    const taskId = sanitizeDebugId(context.taskId) || undefined;
    return {
        category,
        short: copy.short,
        providerMessage: sanitizeProviderText(stored.providerMessage || "") || undefined,
        httpStatus: stored.httpStatus,
        summary: sanitizeProviderText(stored.providerMessage || context.errorSummary || ""),
        reason: copy.reason,
        action: copy.action,
        message: joinSentences(copy.reason, copy.action, debugIdLine(taskId, requestId)),
        errorCode: category,
        providerCode: providerCode || undefined,
        requestId,
        taskId,
        retryable: Boolean(stored.retryable) && !uncertain && !moderation,
        uncertain,
        blockAutomaticRetry,
        blockManualRetry: blockAutomaticRetry && !preparation,
        moderation,
    };
}

export const CONTENT_MODERATION_MESSAGE = "提示词未通过内容安全审核。请修改提示词或参考图后重新生成。";

const LOCAL_DATABASE_ERROR = /(?:^|:\s*)(?:table\s+[a-z0-9_]+\s+has no column named\s+[a-z0-9_]+|no such (?:column|table):\s*[a-z0-9_.]+|(?:UNIQUE|NOT NULL|CHECK) constraint failed:\s*\S+|FOREIGN KEY constraint failed|database (?:is locked|is malformed)|database disk image is malformed|attempt to write a readonly database|disk I\/O error)(?:\b|$)/i;
const HTTP_STATUS = /(?:HTTP\s+|status(?:[_\s]+code)?\s*[:：=]?\s*)(\d{3})\b/i;
const WRAPPED_HTTP_STATUS = /Request failed with status code\s+(\d{3})/i;

type ExtractedFields = {
    code: string;
    type: string;
    status: string;
    message: string;
    param: string;
    requestId: string;
    taskId: string;
};

/**
 * 已归类的失败沿调用链抛出时用它携带结构化结果，接住的一方不再解析 message 文本。
 * message 只给日志和兜底显示用。
 */
export class GenerationFailureError extends Error {
    readonly failure: TaskFailure;
    constructor(failure: TaskFailure, message = "") {
        super(message || failure.reason || failure.category);
        this.name = "GenerationFailureError";
        this.failure = failure;
    }
}

/** 把一次说明转成可随错误或节点保存的结构化失败（不含字典文案）。 */
export function storedFailureFrom(explanation: GenerationFailureExplanation): TaskFailure {
    const catalog = CATALOG_CATEGORIES[explanation.category];
    const fromCatalog = (catalog && catalog.reason === explanation.reason && catalog.action === explanation.action) || (explanation.reason === CATALOG_FALLBACK.reason && explanation.action === CATALOG_FALLBACK.action);
    return {
        version: 1,
        category: explanation.category,
        basis: explanation.reason === CATALOG_FALLBACK.reason ? "status" : explanation.providerCode ? "code" : "local",
        providerCode: explanation.providerCode,
        providerMessage: explanation.providerMessage,
        httpStatus: explanation.httpStatus,
        requestId: explanation.requestId,
        uncertain: explanation.uncertain || undefined,
        retryable: explanation.retryable || undefined,
        ...(fromCatalog ? {} : { reason: explanation.reason, action: explanation.action }),
    };
}

export function explainGenerationError(error: unknown, context: GenerationFailureContext = {}): GenerationFailureExplanation {
    if (error instanceof GenerationFailureError) return explainStoredFailure(error.failure, context);
    const classified = classifyUnknown(error, context);
    // 关键词只让显示分类更准确；能否重试、是否提交待确认按不含关键词的分类判断，与后端 Policy() 一致。
    const policy = withoutKeywords(() => classifyUnknown(error, context));
    const copy = explanationCopy(classified);
    const message = joinSentences(copy.reason, copy.action, debugIdLine(classified.taskId || context.taskId, classified.requestId || context.providerRequestId));
    const moderation = isModerationCategory(classified.category);
    const uncertain = Boolean(policy.uncertain) || policy.category === "submission_uncertain" || policy.category === "download_failed" || (policy.category === "timeout" && policy.status === 524);
    const preparation = confirmedReferencePreparation(classified);
    const blockAutomaticRetry = uncertain || moderation || preparation || Object.hasOwn(REFERENCE_PREPARATION_COPY, classified.providerCode || "") || !CATALOG_CATEGORIES[policy.category]?.autoRetry;
    return {
        category: classified.category,
        short: copy.short,
        providerMessage: classified.providerMessage || undefined,
        httpStatus: classified.status,
        summary: ["local_storage", "local_disk_full"].includes(classified.category) ? copy.reason : sanitizeProviderText(getErrorMessage(error, typeof error === "string" ? error : providerPayloadMessage(error))),
        reason: copy.reason,
        action: copy.action,
        message: message || DEFAULT_GENERATION_ERROR_MESSAGE,
        errorCode: classified.category,
        providerCode: classified.providerCode || undefined,
        requestId: sanitizeDebugId(classified.requestId || (error && typeof error === "object" && "requestId" in error && typeof error.requestId === "string" ? error.requestId : "") || context.providerRequestId) || undefined,
        taskId: sanitizeDebugId(classified.taskId || context.taskId) || undefined,
        retryable: Boolean(policy.retryable) && !uncertain && !moderation && !preparation,
        uncertain,
        blockAutomaticRetry,
        blockManualRetry: blockAutomaticRetry && !preparation,
        moderation,
    };
}

export function generationErrorMessage(error: unknown) {
    return explainGenerationError(error).message;
}

export function generationErrorCode(error: unknown) {
    if (error && typeof error === "object" && "code" in error) {
        const code = (error as { code?: unknown }).code;
        if (typeof code === "string" && isGenerationErrorCode(code)) return code;
    }
    const explained = explainGenerationError(error);
    return explained.category === "unknown" ? undefined : explained.errorCode;
}

/** 不涉及审核指纹的节点失败写入：文本说明加结构化失败，读取时不再解析文本。 */
export function nodeFailureMetadata(error: unknown) {
    const explained = explainGenerationError(error);
    return { errorDetails: explained.message, generationErrorCode: explained.category === "unknown" ? undefined : explained.errorCode, generationFailure: storedFailureFrom(explained) };
}

export function generationFailureMetadata(error: unknown, prompt: string, references: Array<string | { id?: string; storageKey?: string; url?: string }> = []): GenerationFailureMetadata {
    const explained = explainGenerationError(error);
    const inputFingerprint = generationInputFingerprint(prompt, references);
    const generationFailure = storedFailureFrom(explained);
    if (!explained.moderation) return { errorDetails: explained.message, generationErrorSummary: explained.summary, generationErrorCode: explained.category === "unknown" ? undefined : explained.errorCode, generationFailure };
    return {
        errorDetails: explained.message,
        generationFailure,
        generationErrorCode: explained.errorCode,
        failedPromptFingerprint: generationPromptFingerprint(prompt),
        failedInputFingerprint: inputFingerprint,
    };
}

export function isContentModerationError(value: unknown) {
    if (!value) return false;
    if (typeof value === "object" && value && "category" in value && isModerationCategory(String((value as { category?: unknown }).category || ""))) return true;
    const explained = explainGenerationError(value);
    if (explained.moderation) return true;
    const text = getErrorMessage(value, String(value));
    return text.toLowerCase().includes(CONTENT_MODERATION_ERROR_CODE) || text.includes("内容审核未通过") || text.includes("内容安全审核");
}

export function shouldBlockAutomaticRetry(error: unknown, stage?: string) {
    if (stage === "submission_unknown") return true;
    return explainGenerationError(error, { stage }).blockAutomaticRetry;
}

export function shouldBlockManualRetry(error: unknown, stage?: string) {
    return explainGenerationError(error, { stage }).blockManualRetry;
}

export function unchangedModeratedPrompt(
    metadata: { errorDetails?: string; generationErrorCode?: string; failedPromptFingerprint?: string; failedInputFingerprint?: string } | undefined,
    prompt: string,
    references: Array<string | { id?: string; storageKey?: string; url?: string }> = [],
) {
    const moderationFailure = isModerationCategory(metadata?.generationErrorCode || "") || isContentModerationError(metadata?.errorDetails);
    if (!moderationFailure) return false;
    if (metadata?.failedInputFingerprint) return metadata.failedInputFingerprint === generationInputFingerprint(prompt, references);
    if (references.length) return false;
    if (!metadata?.failedPromptFingerprint) return false;
    return metadata.failedPromptFingerprint === generationPromptFingerprint(prompt);
}

export function generationPromptFingerprint(value: string) {
    const normalized = value.trim().replace(/\s+/g, " ");
    let hash = 2166136261;
    for (let index = 0; index < normalized.length; index += 1) {
        hash ^= normalized.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return `${normalized.length}:${(hash >>> 0).toString(36)}`;
}

export function generationInputFingerprint(prompt: string, references: Array<string | { id?: string; storageKey?: string; url?: string }> = []) {
    const referenceKeys = references
        .map((item) => (typeof item === "string" ? item : [item.id, item.storageKey, item.url].filter(Boolean).join("|")))
        .map((item) => item.trim())
        .filter(Boolean)
        .sort();
    return generationPromptFingerprint(`${prompt.trim()}\n${referenceKeys.join("\n")}`);
}

export function isGenerationErrorCode(code: string) {
    return (GENERATION_ERROR_CATEGORIES as readonly string[]).includes(code) || /^(?:model|provider|origin)_[a-z0-9_]{2,80}$/.test(code) || code === CONTENT_MODERATION_ERROR_CODE;
}

type Classified = {
    category: GenerationErrorCategory;
    short?: string;
    reason?: string;
    action?: string;
    providerCode?: string;
    providerMessage?: string;
    requestId?: string;
    taskId?: string;
    status?: number;
    fromCode?: boolean;
    uncertain?: boolean;
    retryable?: boolean;
};

function classifyUnknown(error: unknown, context: GenerationFailureContext): Classified {
    if (context.stage === "submission_unknown") {
        const classified = classifyUnknown(error, { ...context, stage: undefined });
        if (classified.fromCode && classified.uncertain) return classified;
        return { category: "submission_uncertain", uncertain: true, retryable: false };
    }
    if (!error) return { category: "unknown", retryable: false };
    if (typeof error === "object" && error) {
    const record = error as Record<string, unknown>;
        if (record.reason === "local_credential_failed") return { category: "local_credential", status: numericStatus(record.status), fromCode: true, retryable: false };
        if (record.reason === "local_disk_full") return { category: "local_disk_full", status: numericStatus(record.status), fromCode: true, retryable: false };
        if (record.reason === "local_storage_failed") return { category: "local_storage", ...LOCAL_TASK_ADMISSION_FAILURE, fromCode: true, retryable: false };
        if (record.name === "ApiError" && record.reason === "quota_exceeded") {
            return { category: "quota_limit", reason: sanitizeProviderText(String(record.message || "工作区用量已达到上限")), action: "请清理不需要的任务记录或素材后重试", fromCode: true, retryable: false };
        }
        if (record.reason === "stale_revision" || record.code === "canvas_conflict") {
            return { category: "canvas_conflict", fromCode: true, retryable: false };
        }
        if (["node_task_mismatch", "node_mismatch", "canvas_mismatch", "node_deleted"].includes(String(record.reason || ""))) {
            return { category: "result_target_unavailable", status: numericStatus(record.status), fromCode: true, retryable: false };
        }
        if (typeof record.code === "string" && typeof record.message === "string") {
            const vodCopy = vodImageErrorCopy(record.code, record.message);
            if (vodCopy) return vodCopy;
        }
        if (record.code === "download_failed" || record.code === "result_apply_failed" || record.code === "result_target_unavailable") {
            return { category: record.code, fromCode: true, retryable: false };
        }
        if (typeof record.message === "string" && isCanvasSaveConflictText(record.message) && (record.reason === "conflict" || record.status === 409 || record.status === 428)) {
            return { category: "canvas_conflict", fromCode: true, retryable: false };
        }
        const response = record.response && typeof record.response === "object" ? (record.response as Record<string, unknown>) : undefined;
        const status = numericStatus(record.status) ?? numericStatus(record.statusCode) ?? numericStatus(response?.status);
        const data = record.data ?? record.body ?? response?.data ?? record.response;
        if (status || data) {
            const classified = classifyHttp(status, data ?? record);
            if (classified.category !== "unknown" || status) return classified;
        }
        if (record.code === "provider_unavailable" && typeof record.message === "string") {
            const preparation = persistedReferencePreparation(record.message);
            if (preparation) return preparation;
        }
        const structured = classifyText(stringifyAllowlisted(record));
        if (structured.fromCode || structured.category !== "unknown") return structured;
        if (typeof record.reason === "string" && record.reason) {
            const fromReason = classifyText(record.reason);
            if (fromReason.category !== "unknown") return fromReason;
        }
        if (typeof record.message === "string" && record.message) return classifyText(record.message);
    }
    if (error instanceof Error) return classifyText(error.message);
    if (typeof error === "string") return classifyText(error);
    return classifyText(providerPayloadMessage(error));
}

function classifyHttp(status: number | undefined, body: unknown): Classified {
    const text = typeof body === "string" ? body : providerPayloadMessage(body) || (body && typeof body === "object" ? JSON.stringify(body) : "");
    if (persistedReferencePreparation(text)) return { category: "submission_uncertain", status, uncertain: true, retryable: false };
    let classified = classifyText(text || (body && typeof body === "object" ? stringifyAllowlisted(body) : ""));
    if (body && typeof body === "object") {
        const fromObject = classifyText(stringifyAllowlisted(body));
        if (fromObject.fromCode || (fromObject.category !== "unknown" && classified.category === "unknown")) classified = fromObject;
    }
    const fields = extractProviderFields(typeof body === "string" ? body : body && typeof body === "object" ? stringifyAllowlisted(body) : "");
    // 上游原话只用于详情展示；纯文本正文也算上游说明，HTML 已在脱敏时丢弃。
    classified.providerMessage ||= sanitizeProviderText(fields.message || (typeof body === "string" ? body : "")) || undefined;
    classified.providerCode ||= sanitizeProviderCode(fields.code) || undefined;
    // Local API reasons are handled before this provider-response fallback.
    if (classified.category === "local_disk_full" || classified.category === "local_credential") classified = { category: "unknown", retryable: false, providerMessage: classified.providerMessage, providerCode: classified.providerCode };
    if (status === 402 && fields.code === "video_reservation_failed" && fields.message.startsWith("insufficient balance for this video request")) {
        classified = { ...classified, category: "quota_user", fromCode: true, reason: undefined, action: undefined };
    }
    if (classified.category !== "unknown" && !classified.fromCode && !trustProviderMessageStatus(status)) {
        classified = { category: "unknown", retryable: false, providerMessage: classified.providerMessage, providerCode: classified.providerCode };
    }
    if (!classified.fromCode && (classified.category === "unknown" || classified.category === "malformed_response") && status) {
        const providerMessage = classified.providerMessage;
        classified = { category: categoryFromHttpStatus(status), status, retryable: false, providerMessage, providerCode: classified.providerCode };
        // 400/409/422 只说明上游拒绝了请求，不能证明是参数错误。
        if (classified.category === "invalid_params") Object.assign(classified, CATALOG_FALLBACK);
        if (status === 524) {
            classified.category = "timeout";
            classified.uncertain = true;
            classified.reason = "模型服务响应超时，请求可能仍在服务端执行";
            classified.action = "请先查询原任务或到供应商核对状态，不要立即重新提交";
        }
    }
    if (status === 524 && (classified.category === "unknown" || classified.category === "timeout" || classified.category === "provider_unavailable" || classified.category === "malformed_response")) {
        classified.category = "timeout";
        classified.uncertain = true;
        classified.reason = "模型服务响应超时，请求可能仍在服务端执行";
        classified.action = "请先查询原任务或到供应商核对状态，不要立即重新提交";
    }
    if (status === 413 && classified.category === "input_too_large" && !classified.reason) {
        classified.reason = "整次请求的数据量超过接口上限";
        classified.action = "请减少参考素材，或改用可公开访问的素材链接后再提交";
    }
    classified.status = status;
    classified.retryable = retryableCategory(classified.category) && !classified.uncertain;
    return classified;
}

function classifyText(raw: string): Classified {
    const text = raw.trim();
    if (!text) return { category: "unknown", retryable: false };
    // 本地准备失败的完整文案是“请求未发出”的唯一证据，必须先认出来。
    const preparation = persistedReferencePreparation(text);
    if (preparation) return preparation;
    // 只读兼容：没有结构化失败的旧任务/旧节点只存了我们自己生成的中文句子，在这里一次性认回分类。
    const legacy = legacyPersistedCopy(text);
    if (legacy) return legacy;
    const durationCopy = referenceDurationCopy(text);
    if (durationCopy) {
        const debug = text.match(/。排查编号：([^。]+)。?$/)?.[1] || "";
        return {
            category: "invalid_params",
            ...durationCopy,
            requestId: sanitizeDebugId(debug.match(/(?:^| · )请求 ([A-Za-z0-9._:-]{6,127})$/)?.[1]),
            taskId: sanitizeDebugId(debug.match(/^任务 ([A-Za-z0-9._:-]{6,127})(?: · |$)/)?.[1]),
            retryable: false,
        };
    }
    const mediaCopy = referenceMediaConstraintCopy(text);
    if (mediaCopy) {
        const debug = text.match(/。排查编号：([^。]+)。?$/)?.[1] || "";
        return {
            category: mediaCopy.reason.includes("过大") ? "input_too_large" : "invalid_params",
            ...mediaCopy,
            requestId: sanitizeDebugId(debug.match(/(?:^| · )请求 ([A-Za-z0-9._:-]{6,127})$/)?.[1]),
            taskId: sanitizeDebugId(debug.match(/^任务 ([A-Za-z0-9._:-]{6,127})(?: · |$)/)?.[1]),
            retryable: false,
        };
    }
    if (HTML_BODY.test(text)) {
        const status = extractExplicitHttpStatus(text);
        if (status) return classifyHttp(status, "");
        return { category: "malformed_response", retryable: false };
    }
    const storage = resourceStorageFailureMessage(text);
    if (storage) return { category: "input_inaccessible", reason: storage.replace(/。$/, ""), action: "", retryable: false };
    const fields = extractProviderFields(text);
    const vodCopy = vodImageErrorCopy(fields.code, /^[{[]/.test(text) ? fields.message : text);
    if (vodCopy) return { ...vodCopy, requestId: sanitizeDebugId(fields.requestId), taskId: sanitizeDebugId(fields.taskId) };
    // Inspect only the error message, never JSON request echoes or debug fields.
    const databaseMessage = fields.code || fields.type || fields.message || fields.status || /^[{[]/.test(text) ? fields.message : text;
    if (/(write local resource|生成内容写入资源存储失败|database or disk is full|本地磁盘空间不足)/i.test(databaseMessage) && /(no space left on device|not enough space on the disk|disk full|database or disk is full|本地磁盘空间不足)/i.test(databaseMessage)) return { category: "local_disk_full", fromCode: true, retryable: false };
    if (LOCAL_DATABASE_ERROR.test(databaseMessage)) return { category: "local_storage", fromCode: true, requestId: sanitizeDebugId(fields.requestId), taskId: sanitizeDebugId(fields.taskId), retryable: false };
    if (fields.code || fields.type || fields.message || fields.status) {
        // 上游原话只用于详情展示，脱敏后保留；分类判断不读它的语气。
        const base = { providerCode: sanitizeProviderCode(fields.code), providerMessage: sanitizeProviderText(fields.message) || undefined, requestId: sanitizeDebugId(fields.requestId), taskId: sanitizeDebugId(fields.taskId) };
        const fromCode = categoryFromProviderCode(fields.code, fields.type, fields.status);
        if (fromCode) return specialize({ category: fromCode, fromCode: true, ...base }, fields);
        const fromMessage = categoryFromProviderMessage(`${fields.message} ${fields.type} ${fields.status}`);
        if (fromMessage) return specialize({ category: fromMessage, ...base }, fields);
        if (/^[{[]/.test(text)) return { category: "unknown", ...base, retryable: false };
    }
    if (/^[{[]/.test(text)) return { category: "unknown", providerCode: sanitizeProviderCode(fields.code), requestId: sanitizeDebugId(fields.requestId), taskId: sanitizeDebugId(fields.taskId), retryable: false };
    const persisted = legacyPersistedCategory(text);
    if (persisted) return { category: persisted, uncertain: ["timeout", "download_failed", "submission_uncertain"].includes(persisted), retryable: false };
    if (isMalformedText(text)) return { category: "malformed_response", retryable: false };
    const fromFull = categoryFromProviderMessage(text);
    if (fromFull) return specialize({ category: fromFull }, { ...emptyFields(), message: text });
    if (isNetworkText(text)) return { category: "network", retryable: true };
    if (isDownloadText(text)) return { category: "download_failed", uncertain: true, retryable: false };
    if (isCancelledText(text)) return { category: "cancelled", retryable: false };
    if (isResultsMissingText(text)) return { category: "results_missing", retryable: false };
    const status = extractExplicitHttpStatus(text);
    if (status) return classifyHttp(status, "");
    if (/[\u4e00-\u9fff]/.test(text) && !containsInfrastructureDetails(text)) return { category: "unknown", reason: sanitizeProviderText(text), action: "", retryable: false };
    return { category: "unknown", retryable: false };
}

function specialize(classified: Classified, fields: ExtractedFields): Classified {
    fields = { ...fields, message: sanitizeProviderText(fields.message) };
    classified.requestId ||= sanitizeDebugId(fields.message.match(/\brequest\s*id:\s*([A-Za-z0-9_-]{6,127})\b/i)?.[1]);
    const taskConstraint = persistedTaskConstraintCopy(fields.message) || taskConstraintCopy(`${fields.code} ${fields.message}`);
    if (taskConstraint && ["unknown", "invalid_params"].includes(classified.category))
        return {
            ...classified,
            category: "invalid_params",
            ...taskConstraint,
            requestId: classified.requestId || sanitizeDebugId(fields.message.match(/请求 ([A-Za-z0-9._:-]{6,127})/)?.[1]),
            taskId: classified.taskId || sanitizeDebugId(fields.message.match(/任务 ([A-Za-z0-9._:-]{6,127})/)?.[1]),
            retryable: false,
        };
    // Only broad wrappers may be refined by a more specific provider message.
    const genericCode =
        ["", "unknown", "failed", "badrequest", "api_error", "upstream_error", "upstream_rejected", "invalid_request", "invalid_request_error", "invalid_parameter", "invalidparameter", "invalid_argument"].includes(normalizeCode(fields.code)) ||
        catalogGenericCode(fields.code) || /^\d{3}$/.test(fields.code);
    const persistedCopy = persistedModerationCopy(fields.message);
    if (persistedCopy && (classified.category === persistedCopy.category || (genericCode && ["unknown", "invalid_params"].includes(classified.category)))) {
        const persisted = classifyText(fields.message);
        return { ...classified, ...persisted, providerCode: classified.providerCode, requestId: classified.requestId || persisted.requestId, taskId: classified.taskId || persisted.taskId };
    }
    if (genericCode && ["unknown", "invalid_params"].includes(classified.category)) {
        const refined = categoryFromProviderMessage(fields.message);
        if (refined) classified.category = refined;
    }
    if (isModerationCategory(classified.category) || (genericCode && ["unknown", "invalid_params"].includes(classified.category))) {
        const moderationCopy = moderationErrorCopy(fields.code, fields.message);
        if (moderationCopy) return { ...classified, ...moderationCopy, retryable: false };
    }
    const audioOrDuration = referenceAudioCopy(fields.message, normalizeCode(fields.code) === "invalid_reference_audio") || referenceDurationCopy(fields.message);
    if (audioOrDuration) return { ...classified, category: "invalid_params", ...audioOrDuration, retryable: false };
    const mediaCopy = ["unknown", "invalid_params", "input_too_large", "input_inaccessible"].includes(classified.category) ? referenceMediaConstraintCopy(fields.message) : undefined;
    if (mediaCopy) return { ...classified, category: mediaCopy.reason.includes("过大") ? "input_too_large" : "invalid_params", ...mediaCopy, retryable: false };
    if (classified.category === "invalid_params") {
        const refined = categoryFromProviderMessage(fields.message);
        if (refined === "context_too_long" || refined === "input_inaccessible" || refined === "input_too_large" || refined === "model_missing") classified.category = refined;
    }
    // 字典已声明具体审核方向的错误码，不再按正文改判。
    const declaredModeration = CATALOG_CODES[normalizeCode(fields.code)]?.category === classified.category || keywordCategory(fields.message) === classified.category;
    if (isModerationCategory(classified.category) && !declaredModeration && !["moderation_reference", "moderation_output"].includes(fields.code)) classified.category = moderationCategoryFromMessage(`${fields.message} ${fields.code}`.toLowerCase());
    const normalized = `${fields.message} ${fields.code}`.toLowerCase();
    if (classified.category === "invalid_params") {
        const duration = fields.message.match(/duration\s+(?:must|should)\s+be\s+between\s+(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)?\s+and\s+(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)\b/i);
        if (duration && Number(duration[1]) <= Number(duration[2])) {
            const reference = fields.message.includes("素材") || /reference|audio/i.test(fields.message);
            classified.reason = reference ? "参考素材时长不符合模型要求" : "视频时长不符合模型要求";
            classified.action = reference ? `请检查每段参考音频和视频，将不符合要求的素材调整为 ${duration[1]}–${duration[2]} 秒后重新提交` : `请将时长调整为 ${duration[1]}–${duration[2]} 秒后重试`;
        }
        const height = fields.message.match(/height\s+(?:must|should)\s+be\s+between\s+(\d+)\s*(?:px|pixels?)?\s+and\s+(\d+)\s*(?:px|pixels?)/i);
        if (height) {
            classified.reason = "参考素材高度不符合模型要求";
            classified.action = `请将高度调整为 ${height[1]}–${height[2]} 像素后重新提交`;
        }
        const width = fields.message.match(/width\s+(?:must|should)\s+be\s+between\s+(\d+)\s*(?:px|pixels?)?\s+and\s+(\d+)\s*(?:px|pixels?)/i);
        if (width && !height) {
            classified.reason = "参考素材宽度不符合模型要求";
            classified.action = `请将宽度调整为 ${width[1]}–${width[2]} 像素后重新提交`;
        }
        const aspect = fields.message.match(/aspect(?:\s*ratio)?\s+(?:must|should)\s+be\s+between\s+(\d+(?:\.\d+)?)\s+and\s+(\d+(?:\.\d+)?)/i);
        if (aspect) {
            classified.reason = "参考素材宽高比不符合模型要求";
            classified.action = `请将宽高比调整为 ${aspect[1]}–${aspect[2]} 后重新提交`;
        }
        const pixels = fields.message.match(/(?:pixel(?:s)?(?:\s+count)?|total\s+pixels)\s+(?:must|should)\s+be\s+between\s+(\d+)\s+and\s+(\d+)/i);
        if (pixels) {
            classified.reason = "参考素材像素总量不符合模型要求";
            classified.action = `请将参考素材的宽×高调整到 ${pixels[1]}–${pixels[2]} 像素；修改生成分辨率不会改变参考素材`;
        }
    }
    if (classified.category === "input_too_large") {
        if (
            normalizeCode(fields.code) === "video_request_body_too_large" ||
            fields.message.startsWith("整次请求的数据量超过接口上限") ||
            /(?:request\s+(?:body|entity|payload)|payload)\s+(?:is\s+)?too\s+large|(?:request|payload).{0,24}(?:exceeds?|larger than)/i.test(fields.message)
        ) {
            classified.reason = "整次请求的数据量超过接口上限";
            classified.action = "请减少参考素材，或改用可公开访问的素材链接后再提交";
        } else if (/(?:file|image|video|audio)\s+too\s+large/i.test(fields.message)) {
            classified.reason = "单个参考文件过大";
            classified.action = "请压缩或更换该素材后再提交";
        }
    }
    if (((normalized.includes("thinking") || normalized.includes("reasoning")) && normalized.includes("tool_choice")) || (normalized.includes("tool_choice") && (normalized.includes("not support") || normalized.includes("unsupported")))) {
        classified.category = "invalid_params";
        classified.reason = "当前模型为思考或推理模式，不支持强制工具调用";
        classified.action = "请改用自动工具选择或更换非思考模式模型";
    }
    classified.retryable = retryableCategory(classified.category);
    return classified;
}

function referenceDurationCopy(text: string): CategoryCopy | undefined {
    const audio = referenceAudioCopy(text);
    if (audio) return audio;
    const numbered = text.match(/^第 (\d+) 段参考(音频|视频)时长为 (\d+(?:\.\d+)?) 秒[，。]需要 (\d+(?:\.\d+)?)–(\d+(?:\.\d+)?) 秒/);
    if (numbered) return { reason: `第 ${numbered[1]} 段参考${numbered[2]}时长为 ${numbered[3]} 秒`, action: `需要 ${numbered[4]}–${numbered[5]} 秒；请裁剪或更换这段素材后再提交` };
    const missing = text.match(/^第 (\d+) 段参考(音频|视频)的时长无法读取/);
    if (missing) return { reason: `第 ${missing[1]} 段参考${missing[2]}的时长无法读取`, action: "请重新导入素材后再提交" };
    const persisted = text.match(/^参考素材时长不符合模型要求。请检查每段参考音频和视频，将不符合要求的素材调整为 (\d+(?:\.\d+)?)–(\d+(?:\.\d+)?) 秒/);
    if (persisted) return { reason: "参考素材时长不符合模型要求", action: `请检查每段参考音频和视频，将不符合要求的素材调整为 ${persisted[1]}–${persisted[2]} 秒后重新提交` };
}

function referenceAudioCopy(text: string, invalidAudio = false): CategoryCopy | undefined {
    const duration = text.match(/^reference audio (\d+) is (\d+(?:\.\d+)?) seconds; use audio between (\d+(?:\.\d+)?) and (\d+(?:\.\d+)?) seconds/i);
    if (duration) return { reason: `第 ${duration[1]} 段参考音频时长为 ${duration[2]} 秒`, action: `需要 ${duration[3]}–${duration[4]} 秒；请裁剪或更换这段素材后再提交` };
    const total =
        text.match(/^reference audio is (\d+(?:\.\d+)?) seconds in total; this model accepts at most (\d+(?:\.\d+)?) seconds of reference audio/i) || text.match(/^参考音频总时长为 (\d+(?:\.\d+)?) 秒[。，](?:该|当前)模型最多支持 (\d+(?:\.\d+)?) 秒/);
    if (total) return { reason: `参考音频总时长为 ${total[1]} 秒`, action: `该模型最多支持 ${total[2]} 秒参考音频；请裁剪或减少参考音频后再提交` };
    const numbered = text.match(/^reference audio (\d+)(?::| requires| exceeds)/i);
    const label = numbered ? `第 ${numbered[1]} 段参考音频` : "参考音频";
    const persisted = text.match(/^(第 \d+ 段参考音频|参考音频)(无法下载|的格式或时长无法读取|文件过大|不符合模型要求)。/);
    const issue =
        persisted?.[2] ||
        (invalidAudio || numbered
            ? /15 MiB|byte limit|at most.*MiB/i.test(text)
                ? "文件过大"
                : /duration could not be measured|invalid.*audio|unsupported|readable audio track/i.test(text)
                  ? "的格式或时长无法读取"
                  : /download|HTTPS URL|URL.*(?:policy|allowed)|redirect|readable within/i.test(text)
                    ? "无法下载"
                    : "不符合模型要求"
            : "");
    if (!issue) return;
    const actions: Record<string, string> = {
        无法下载: "请重新上传音频，确认素材链接可公开访问后再提交",
        的格式或时长无法读取: "请将音频重新导出为 MP3、WAV 或 M4A，确认文件完整且含有音轨后再上传",
        文件过大: "请压缩或更换音频，确保文件不超过模型的大小限制后再提交",
        不符合模型要求: "请检查参考音频的时长、格式和大小，调整后再提交",
    };
    return { reason: `${persisted?.[1] || label}${issue}`, action: actions[issue] };
}

function extractProviderFields(raw: string): ExtractedFields {
    const fields = emptyFields();
    if (raw.length > 16384) return fields;
    const suffix = raw.match(/\s*\(request id:\s*([A-Za-z0-9._:-]{6,127})\)\s*$/i);
    if (suffix) raw = raw.slice(0, suffix.index);
    const tryParse = (value: string) => {
        try {
            const parsed = JSON.parse(value) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                Object.assign(fields, walkProviderFields(parsed as Record<string, unknown>, 0));
                fields.requestId ||= sanitizeDebugId(suffix?.[1]);
            }
        } catch {
            return;
        }
    };
    tryParse(raw.trim());
    if (fields.message.startsWith("{") || fields.message.startsWith("[")) {
        const nested = emptyFields();
        try {
            const parsed = JSON.parse(fields.message) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) Object.assign(nested, walkProviderFields(parsed as Record<string, unknown>, 0));
        } catch {
            /* keep outer fields */
        }
        if (nested.message) fields.message = nested.message;
        if (nested.code) fields.code = nested.code;
        if (nested.type) fields.type = nested.type;
    }
    if (fields.message || fields.code) return fields;
    for (let index = raw.indexOf("{"); index >= 0; index = raw.indexOf("{", index + 1)) {
        tryParse(raw.slice(index).trim());
        if (fields.message || fields.code) return fields;
    }
    return fields;
}

function walkProviderFields(payload: Record<string, unknown>, depth: number): ExtractedFields {
    const fields = emptyFields();
    if (depth > 5) return fields;
    fields.code = allowlistedString(payload.code);
    fields.type = allowlistedString(payload.type);
    fields.status = allowlistedString(payload.status);
    fields.message = allowlistedString(payload.message) || allowlistedString(payload.msg) || allowlistedString(payload.detail);
    fields.param = allowlistedString(payload.param) || allowlistedString(payload.parameter);
    fields.requestId = allowlistedString(payload.request_id) || allowlistedString(payload.requestId) || allowlistedString(payload["request-id"]);
    fields.taskId = allowlistedString(payload.task_id) || allowlistedString(payload.taskId);
    // MiniMax 把业务错误放在 base_resp；数字码加 "minimax:" 前缀后再查字典，避免与其他供应商撞号。
    const baseResp = payload.base_resp && typeof payload.base_resp === "object" ? (payload.base_resp as Record<string, unknown>) : undefined;
    const baseRespCode = allowlistedString(baseResp?.status_code);
    if (baseRespCode) {
        fields.code ||= `minimax:${baseRespCode}`;
        fields.message ||= allowlistedString(baseResp?.status_msg);
    }
    const nested = [payload.error, payload.data, payload.output, payload.promptFeedback].filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)));
    for (const child of nested) {
        const walked = walkProviderFields(child, depth + 1);
        if (!fields.code || (child === payload.error && walked.code)) fields.code = walked.code;
        if (!fields.type) fields.type = walked.type;
        if (!fields.status) fields.status = walked.status;
        if (!fields.message || (child === payload.error && walked.message)) fields.message = walked.message;
        if (!fields.param) fields.param = walked.param;
        if (!fields.requestId) fields.requestId = walked.requestId;
        if (!fields.taskId) fields.taskId = walked.taskId;
        if (allowlistedString(child.blockReason)) {
            fields.code = fields.code || allowlistedString(child.blockReason);
            fields.message = fields.message || "blocked by content safety policy";
        }
    }
    return fields;
}

function categoryFromProviderCode(...values: string[]): GenerationErrorCategory | "" {
    for (const value of values) {
        const normalized = normalizeCode(value);
        if (!normalized || normalized === "0" || normalized === "success" || normalized === "ok") continue;
        if ((GENERATION_ERROR_CATEGORIES as readonly string[]).includes(normalized)) return normalized as GenerationErrorCategory;
        if (PROVIDER_CODE_CATEGORIES[normalized]) return PROVIDER_CODE_CATEGORIES[normalized];
        const moderationCopy = moderationErrorCopy(normalized, "");
        if (moderationCopy) return moderationCopy.category;
        if (/^sensitivecontentdetected(?:\.|$)/.test(normalized)) return "moderation_input";
        if (normalized.includes("content_filter") || normalized.includes("contentpolicy") || normalized.includes("sensitive_words")) return "moderation_input";
        if (normalized.includes("insufficient") && (normalized.includes("quota") || normalized.includes("balance"))) return "quota_unknown";
        if (normalized.includes("rate_limit") || normalized.includes("throttl")) return "throttled";
        if (normalized.includes("context_length") || normalized.includes("max_tokens")) return "context_too_long";
        if (normalized.includes("model_not") || normalized.includes("invalid_model")) return "model_missing";
        if (normalized.includes("auth") && (normalized.includes("invalid") || normalized.includes("fail") || normalized.includes("unauth"))) return "auth";
        if (normalized.includes("permission") || normalized.includes("forbidden")) return "permission";
    }
    return "";
}

function referenceMediaConstraintCopy(text: string): CategoryCopy | undefined {
    text = text.split("。排查编号：", 1)[0];
    if (text.startsWith("当前渠道需要在线素材链接：")) {
        const [reason, ...action] = text.split("。");
        return { reason, action: action.join("。") };
    }
    const unreadableFps = text.match(/^(第 \d+ 个参考视频帧率无法读取)/);
    if (unreadableFps) return {reason:unreadableFps[1],action:"请重新导出 MP4/MOV 视频后上传，确保文件完整且包含有效的视频轨"};
    const measuredFps = text.match(/^(第 \d+ 个参考视频平均帧率为 \d+(?:\.\d+)? FPS)[，。](?:需要 |请将参考视频重新导出为 )(\d+)–(\d+) FPS/);
    if (measuredFps) return { reason: measuredFps[1], action: `请将参考视频重新导出为 ${measuredFps[2]}–${measuredFps[3]} FPS 后再提交` };
    const fps = text.match(/^(?:素材转换失败:\s*)?(?:frame rate|framerate|fps) must be between (\d+(?:\.\d+)?)\s*(?:fps)? and (\d+(?:\.\d+)?)[.\s]*$/i);
    if (fps) return { reason: "参考视频帧率不符合要求", action: `请将参考视频重新导出为 ${fps[1]}–${fps[2]} FPS 后再提交` };
    if (text.startsWith("参考视频帧率不符合要求。请将参考视频重新导出为 ")) return { reason: text.split("。")[0], action: text.slice(text.indexOf("。") + 1) };
    if (/^(?:(?:素材转换失败:\s*)?(?:unsupported (?:video |audio )?codec|(?:video |audio )?codec (?:is )?not supported)[.\s]*$|参考素材编码不受当前模型支持。)/i.test(text)) return { reason: "参考素材编码不受当前模型支持", action: "请将视频重新导出为常见的 H.264 MP4，音频重新导出为 MP3 或 WAV 后替换素材；只修改文件后缀无效" };
    if (/^(?:asset (?:is )?(?:not ready|still processing)[.\s]*$|参考素材仍在处理中。)/i.test(text)) return { reason: "参考素材仍在处理中", action: "请在素材库确认处理完成后再生成，不要重复上传或反复提交" };
    if (/^(?:asset (?:access denied|permission denied|forbidden)[.\s]*$|无权访问参考素材。)/i.test(text)) return { reason: "无权访问参考素材", action: "请使用上传该素材的账号与渠道，或重新上传原文件；检查素材权限，无需修改提示词" };
    const pixelPersisted = text.match(/^(参考素材像素总量不符合模型要求)。((?:请将参考素材的宽×高调整到) \d+–\d+ 像素[^{}]*)$/);
    if (pixelPersisted) return { reason: pixelPersisted[1], action: pixelPersisted[2] };
    const videoPersisted = text.match(/^(第 \d+ 个参考视频(?:无法读取|格式或地址不支持|文件过大|尺寸为 \d+×\d+|时长为 \d+(?:\.\d+)? 秒|像素总量为 \d+（\d+×\d+）))[。]([^{}]+)$/);
    if (videoPersisted) return { reason: videoPersisted[1], action: videoPersisted[2] };

    const persisted = text.match(/^参考素材(宽度|高度|宽高比)不符合模型要求。请将(?:宽度|高度|宽高比)调整为 (\d+(?:\.\d+)?)–(\d+(?:\.\d+)?)( 像素| )后重新提交/);
    if (persisted) return { reason: `参考素材${persisted[1]}不符合模型要求`, action: `请将${persisted[1]}调整为 ${persisted[2]}–${persisted[3]}${persisted[4]}后重新提交` };
    const single = text.match(/^(第 \d+ (?:张|个|段)参考(?:图|视频|音频)(?:宽度|高度|宽高比|时长)为 \d+(?:\.\d+)?(?: 像素| 秒)?)[，。]需要 ((?:至少|不超过) \d+(?:\.\d+)?(?: 像素| 秒)?)/);
    if (single) return { reason: single[1], action: `需要 ${single[2]}；${single[1].includes("时长") ? "请裁剪或更换这段素材后再提交" : "请调整尺寸或更换后再提交"}` };
    const size = text.match(/^第 (\d+) (张|个|段)参考(图|视频|音频)(宽度|高度)为 (\d+) 像素[，。]需要 (\d+)–(\d+) 像素/);
    if (size) return { reason: `第 ${size[1]} ${size[2]}参考${size[3]}${size[4]}为 ${size[5]} 像素`, action: `需要 ${size[6]}–${size[7]} 像素；请调整尺寸或更换后再提交` };
    const aspect = text.match(/^第 (\d+) (张|个|段)参考(图|视频|音频)宽高比为 (\d+(?:\.\d+)?)[，。]需要 (\d+(?:\.\d+)?)–(\d+(?:\.\d+)?)/);
    if (aspect) return { reason: `第 ${aspect[1]} ${aspect[2]}参考${aspect[3]}宽高比为 ${aspect[4]}`, action: `需要 ${aspect[5]}–${aspect[6]}；请调整尺寸或更换后再提交` };
    const videoDuration = text.match(/^(第 \d+ 个参考视频时长为 \d+(?:\.\d+)? 秒)，需要 (\d+)–(\d+) 秒/);
    if (videoDuration) return { reason: videoDuration[1], action: `请将这段参考视频裁剪或更换为 ${videoDuration[2]}–${videoDuration[3]} 秒` };
    const videoRead = text.match(/^第 (\d+) 个参考视频[：:]?(?:参考视频)?(?:尺寸|时长)?(?:下载失败|无法读取|无法完整读取|数据无法读取|分段读取失败|在读取期间发生变化|时长无法读取|尺寸无法读取)/);
    if (videoRead) return { reason: `第 ${videoRead[1]} 个参考视频无法读取`, action: "请检查素材链接，或重新导出 MP4/MOV 文件后导入" };
    const videoFormat = text.match(/^第 (\d+) 个参考视频[：:]?(?:参考视频)?需使用/);
    if (videoFormat) return { reason: `第 ${videoFormat[1]} 个参考视频格式或地址不支持`, action: "请导入 MP4/MOV 文件，或使用可公开访问的 HTTP/HTTPS 视频链接" };
    const videoBytes = text.match(/^第 (\d+) 个参考视频[：:]?(?:参考视频)?文件不能超过 (\d+)MB/);
    if (videoBytes) return { reason: `第 ${videoBytes[1]} 个参考视频文件过大`, action: `请压缩至 ${videoBytes[2]}MB 以内或更换素材` };
    const videoSize = text.match(/^(第 \d+ 个参考视频尺寸为 \d+×\d+)，需要宽高均在 (\d+)–(\d+) 像素之间/);
    if (videoSize) return { reason: videoSize[1], action: `请将这段参考视频的宽和高均调整到 ${videoSize[2]}–${videoSize[3]} 像素` };
    const pixelDetail = text.match(/^(第 \d+ (?:张|个|段)参考(?:图|视频|音频)像素总量为 \d+（\d+×\d+）)，需要 ([^；]+) 像素/);
    if (pixelDetail) return { reason: pixelDetail[1], action: `需要 ${pixelDetail[2]} 像素；请调整这份素材的尺寸或更换原文件，修改生成分辨率不会改变参考素材` };
    const unknownSize = text.match(/^(第 \d+ 个参考视频尺寸无法读取)/);
    if (unknownSize) return { reason: unknownSize[1], action: "请重新导出 MP4/MOV 后导入" };
    const pixels = text.match(/^第 (\d+) (张|个|段)参考(图|视频|音频)像素总量/);
    if (pixels) return { reason: `第 ${pixels[1]} ${pixels[2]}参考${pixels[3]}像素总量不符合当前模型要求`, action: "请调整尺寸或更换后再提交" };
    const file = text.match(/^第 (\d+) (张|个|段)参考(图|视频|音频)文件过大[，。]当前模型单文件上限为 ([^；;]+)/);
    if (file) return { reason: `第 ${file[1]} ${file[2]}参考${file[3]}文件过大`, action: `当前模型单文件上限为 ${file[4]}；请压缩或更换后再提交` };
    if (text.startsWith("整次请求的参考素材合计过大")) return { reason: "整次请求的参考素材合计过大", action: "请减少素材后再提交" };
}

function categoryFromProviderMessage(raw: string): GenerationErrorCategory | "" {
    const normalized = sanitizeProviderText(raw).toLowerCase();
    if (!normalized.trim()) return "";
    // 字典关键词优先：新的上游说法只需在 error_catalog.json 里加一行。
    const keyword = keywordCategory(normalized);
    if (keyword) return keyword;
    if (/duration\s+(?:must|should)\s+be\s+between\s+\d/.test(normalized)) return "invalid_params";
    if (
        /(?:width|height)\s+(?:must|should)\s+be\s+between\s+\d/.test(normalized) ||
        /aspect(?:\s*ratio)?\s+(?:must|should)\s+be\s+between/.test(normalized) ||
        /(?:pixel(?:s)?(?:\s+count)?|total\s+pixels)\s+(?:must|should)\s+be\s+between/.test(normalized)
    )
        return "invalid_params";
    if (((normalized.includes("thinking") || normalized.includes("reasoning")) && normalized.includes("tool_choice")) || (normalized.includes("tool_choice") && (normalized.includes("not support") || normalized.includes("unsupported"))))
        return "invalid_params";
    const moderationCopy = moderationErrorCopy("", normalized);
    if (moderationCopy) return moderationCopy.category;
    if (containsContentSafety(normalized)) return moderationCategoryFromMessage(normalized);
    if (normalized.includes("insufficient_quota") || ((normalized.includes("quota") || normalized.includes("balance") || normalized.includes("额度") || normalized.includes("余额") || normalized.includes("欠费")) && !normalized.includes("rate")))
        return normalized.includes("arrearage") || normalized.includes("billing_hard_limit") ? "quota_upstream" : "quota_unknown";
    if (normalized.includes("rate limit") || normalized.includes("too many requests") || normalized.includes("throttl") || normalized.includes("频繁")) return "throttled";
    if (normalized.includes("context length") || normalized.includes("too many tokens") || normalized.includes("max_tokens") || (normalized.includes("长度") && (normalized.includes("最大") || normalized.includes("超出")))) return "context_too_long";
    if (normalized.includes("model_not_found") || normalized.includes("model not found") || normalized.includes("模型不存在") || normalized.includes("当前模型或接口不可用")) return "model_missing";
    if (normalized.includes("invalid api key") || normalized.includes("incorrect api key") || normalized.includes("authentication") || normalized.includes("unauthorized") || normalized.includes("鉴权失败")) return "auth";
    if (normalized.includes("permission") && (normalized.includes("denied") || normalized.includes("model") || normalized.includes("access"))) return "permission";
    if (normalized.includes("url error") || normalized.includes("failed to download") || normalized.includes("cannot fetch") || normalized.includes("invalid image url") || normalized.includes("无法读取")) return "input_inaccessible";
    if (normalized.includes("too large") || normalized.includes("payload too large") || normalized.includes("过大") || normalized.startsWith("整次请求的数据量超过接口上限") || /(?:request|payload).{0,24}(?:exceeds?|larger than)/i.test(normalized))
        return "input_too_large";
    if (normalized.includes("invalid") || normalized.includes("parameter") || normalized.includes("argument") || normalized.includes("请检查模型")) return "invalid_params";
    return "";
}

function containsContentSafety(normalized: string) {
    return (
        normalized.includes("flagged by a content checker") ||
        /\brejected (?:by the|as a result of (?:our|the)) safety system\b/.test(normalized) ||
        normalized.includes("contentmoderationfailed") ||
        normalized.includes("invalidparameter.voilationcontent") ||
        normalized.includes("invalidparameter.violationcontent") ||
        normalized.includes("上游内容安全策略") ||
        normalized.includes("sensitive_words_detected") ||
        normalized.includes("content policy") ||
        normalized.includes("content safety") ||
        normalized.includes("safety policy") ||
        normalized.includes("data inspection") ||
        normalized.includes("prohibited_content") ||
        normalized.includes("内容安全审核") ||
        normalized.includes("内容审核未通过") ||
        (normalized.includes("blocked by") && (normalized.includes("safety") || normalized.includes("policy") || normalized.includes("content"))) ||
        (normalized.includes("safety") && (normalized.includes("blocked") || normalized.includes("violat") || normalized.includes("filter")))
    );
}

function moderationCategoryFromMessage(normalized: string): GenerationErrorCategory {
    if (/prompt\s+(?:or|and)\s+(?:reference|input)|提示词或参考/.test(normalized)) return "moderation_input";
    if (normalized.includes("reference image") || normalized.includes("input image") || normalized.includes("参考图")) return "moderation_reference";
    if (normalized.includes("output") && (normalized.includes("image") || normalized.includes("video") || normalized.includes("result"))) return "moderation_output";
    return "moderation_input";
}

function categoryFromHttpStatus(status: number): GenerationErrorCategory {
    if (status === 401) return "auth";
    if (status === 403) return "permission";
    if (status === 402) return "quota_unknown";
    if (status === 404) return "model_missing";
    if (status === 408 || status === 504 || status === 524) return "timeout";
    if (status === 409) return "invalid_params";
    if (status === 413) return "input_too_large";
    if (status === 400 || status === 422) return "invalid_params";
    if (status === 429) return "throttled";
    if (status >= 500) return "provider_unavailable";
    return "unknown";
}

function trustProviderMessageStatus(status?: number) {
    if (!status) return true;
    if (status >= 200 && status < 300) return true;
    return status === 400 || status === 402 || status === 409 || status === 413 || status === 422 || status === 429 || status === 451;
}

function extractExplicitHttpStatus(raw: string) {
    const match = raw.match(HTTP_STATUS) || raw.match(WRAPPED_HTTP_STATUS);
    const status = match ? Number(match[1]) : 0;
    return status >= 400 && status <= 599 ? status : 0;
}

function explanationCopy(classified: Classified): CategoryCopy & { short: string } {
    const entry = CATALOG_CODES[normalizeCode(classified.providerCode || "")];
    // 准备失败文案代表“本地确认未提交”，只能由本地类型化错误给出，不借给同名上游代码。
    const codeEntry = entry && !entry.preparation && entry.category === classified.category ? entry : undefined;
    const short = classified.short || codeEntry?.short || CATALOG_CATEGORIES[classified.category]?.short || CATALOG_CATEGORIES.unknown.short;
    if (classified.reason) return { short, reason: classified.reason, action: classified.action || "" };
    if (codeEntry?.reason) return { short, reason: codeEntry.reason, action: codeEntry.action || "" };
    return { short, ...(CATEGORY_COPY[classified.category] || CATEGORY_COPY.unknown) };
}

function allowlistedString(value: unknown) {
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" && value !== 0) return String(value);
    return "";
}

function numericStatus(value: unknown) {
    if (typeof value === "number" && value >= 400 && value <= 599) return value;
    if (typeof value === "string" && /^\d{3}$/.test(value)) {
        const status = Number(value);
        return status >= 400 && status <= 599 ? status : undefined;
    }
    return undefined;
}

function stringifyAllowlisted(value: unknown) {
    try {
        return JSON.stringify(value);
    } catch {
        return "";
    }
}

function emptyFields(): ExtractedFields {
    return { code: "", type: "", status: "", message: "", param: "", requestId: "", taskId: "" };
}

function isNetworkText(value: string) {
    return /\b(?:dial tcp|connection refused|connection reset|forcibly closed by the remote host|software caused connection abort|connection was aborted by the software in your host machine|wsaeconnreset|wsaeconnaborted|no such host|i\/o timeout|context deadline exceeded|network error|failed to fetch|fetch failed|socket hang up|econnrefused|econnreset|etimedout)\b/i.test(value);
}

function isMalformedText(value: string) {
    return /(?:接口返回非 JSON|没有返回有效 JSON|invalid character|unexpected end of json|<!doctype|<html)/i.test(value);
}

function isDownloadText(value: string) {
    return value.includes("视频结果下载失败") || (value.includes("下载失败") && value.includes("结果"));
}

function isCancelledText(value: string) {
    return value.includes("任务已取消") || value.includes("请求已取消") || /context canceled/i.test(value);
}

function isResultsMissingText(value: string) {
    return value.includes("没有返回图片") || value.includes("没有返回视频") || value.includes("没有可用结果") || value.includes("接口没有返回");
}

function containsInfrastructureDetails(value: string) {
    return /(?:接口请求失败|Request failed with status code|https?:\/\/|\b(?:GET|POST|PUT|PATCH|DELETE)\s+["']?|Bad Gateway|Service Unavailable|Gateway Timeout|upstream_error)/i.test(value);
}

function providerPayloadMessage(payload: unknown): string {
    if (typeof payload === "string") return payload.trim();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "";
    const record = payload as Record<string, unknown>;
    if (record.error && typeof record.error === "object") {
        const nested = providerPayloadMessage(record.error);
        if (nested) return nested;
    }
    for (const key of ["message", "msg", "detail"] as const) {
        const value = record[key];
        if (typeof value === "string" && value.trim()) return value.trim();
    }
    return typeof record.error === "string" ? record.error.trim() : "";
}

const REFERENCE_PREPARATION_COPY: Record<string, CategoryCopy> = Object.fromEntries(
    Object.entries(CATALOG_CODES).flatMap(([code, entry]) => (entry.preparation && entry.reason ? [[code, { reason: entry.reason, action: entry.action || "" }]] : [])),
);

function persistedReferencePreparation(raw: string): Classified | undefined {
    const text = raw.trim();
    const debug = text.match(/。排查编号：([^。]+)。?$/)?.[1] || "";
    const requestId = sanitizeDebugId(debug.match(/(?:^| · )请求 ([A-Za-z0-9._:-]{6,127})$/)?.[1]);
    const taskId = sanitizeDebugId(debug.match(/^任务 ([A-Za-z0-9._:-]{6,127})(?: · |$)/)?.[1]);
    for (const [providerCode, copy] of Object.entries(REFERENCE_PREPARATION_COPY)) {
        const message = joinSentences(copy.reason, copy.action, debugIdLine(taskId, requestId));
        if (text === message || text === message.replace(/。$/, "")) {
            return { category: "provider_unavailable", ...copy, providerCode, requestId, taskId, fromCode: true, retryable: false };
        }
    }
}

function confirmedReferencePreparation(classified: Classified) {
    const copy = REFERENCE_PREPARATION_COPY[classified.providerCode || ""];
    return Boolean(copy && !classified.uncertain && classified.category === "provider_unavailable" && classified.reason === copy.reason && classified.action === copy.action);
}

function resourceStorageFailureMessage(value: string) {
    if (!value) return "";
    if (isLocalRuntimeMode() && /(?:参考(?:图片|媒体)上传失败|OSS 上传失败|对象存储|腾讯云 COS|七牛云)/i.test(value)) {
        return "本地参考素材保存失败，请检查本地资源目录后重试。";
    }
    if (/\bUserDisable\b/i.test(value)) return "对象存储账号已停用，请检查或更换对象存储配置。";
    if (/(?:参考(?:图片|媒体)上传失败|OSS 上传失败|对象存储|腾讯云 COS|七牛云)/i.test(value)) {
        return "参考素材上传到对象存储失败，请检查对象存储配置后重试。";
    }
    return "";
}
