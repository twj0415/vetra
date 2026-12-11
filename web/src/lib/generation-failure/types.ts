import type { GenerationErrorCategory } from "./catalog";

export type GenerationFailureExplanation = {
    httpStatus?: number;
    summary?: string;
    category: GenerationErrorCategory;
    /** 卡片上显示的短原因（不超过 8 个字）。 */
    short: string;
    reason: string;
    action: string;
    /** 脱敏后的上游原话，只在详情里展示。 */
    providerMessage?: string;
    message: string;
    errorCode: string;
    providerCode?: string;
    requestId?: string;
    taskId?: string;
    retryable: boolean;
    uncertain: boolean;
    blockAutomaticRetry: boolean;
    blockManualRetry: boolean;
    moderation: boolean;
};

/** 后端写入终态时保存的结构化失败（tasks.failure）。只有分类和证据，展示文案按字典补齐。 */
export type TaskFailure = {
    version: number;
    category: string;
    /** 只在显示分类来自字典关键词时存在：提交与重试判断用它。 */
    policyCategory?: string;
    basis?: "local" | "code" | "keyword" | "rule" | "status" | "none";
    providerCode?: string;
    providerMessage?: string;
    reason?: string;
    action?: string;
    httpStatus?: number;
    requestId?: string;
    uncertain?: boolean;
    retryable?: boolean;
};

export type GenerationFailureMetadata = {
    generationErrorSummary?: string;
    errorDetails: string;
    /** 结构化失败；节点读取时优先于 errorDetails 文本。 */
    generationFailure?: TaskFailure;
    generationErrorCode?: string;
    failedPromptFingerprint?: string;
    failedInputFingerprint?: string;
};

export type GenerationFailureContext = {
    errorSummary?: string;
    failureDiagnostics?: GenerationFailureDiagnostics;
    completedAt?: string;
    updatedAt?: string;
    taskId?: string;
    providerRequestId?: string;
    model?: string;
    createdAt?: string;
    stage?: string;
};

export type GenerationFailureDiagnostics = {
    source: "local_validation" | "upstream_http" | "upstream_response" | "local_result" | "local_response" | "reference_upload" | "client_result" | "unknown";
    version?: string;
    platform?: string;
    executionResult?: string;
    omittedRequests?: number;
    requests?: { operation: string; method: string; dispatched: boolean; transportPhase?: string; transportRoute?: string; outcome: string; httpStatus?: number; requestId?: string; providerCode?: string; summary?: string; startedAt: string; durationMs: number; requestBytes?: number; receivedBytes?: number; declaredResponseBytes?: number; responseLimitBytes?: number }[];
    input?: { protocol?: string; model?: string; size?: string; quality?: string; count?: string; promptChars: number; imageCount: number; videoCount: number; audioCount: number; images?: { bytes: number; width: number; height: number }[]; imageLimitsRecorded?: boolean; maxImages?: number; maxImageBytes?: number };
    summary?: string;
    providerCode?: string;
    httpStatus?: number;
    requestId?: string;
    providerTaskId?: string;
    param?: string;
    stage?: string;
    capturedAt?: string;
};
