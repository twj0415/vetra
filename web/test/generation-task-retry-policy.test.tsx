import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { GenerationTaskFailureNotice } from "../src/components/generation/generation-failure-notice";
import { generationTaskRetryBlockReason } from "../src/lib/generation-task-error";
import { creationTaskFailure } from "../src/pages/create/creation-media-state";
import { taskRetryBlocked } from "../src/lib/generation-task-state";
import type { GenerationTask } from "../src/services/api/task-center";

const base: GenerationTask = { id: "original", type: "canvas_image", status: "failed", prompt: "dog", attempts: 1, createdAt: "2026-11-04T00:00:00Z", updatedAt: "2026-11-04T00:01:00Z" };

for (const [name, patch, allowed] of [
    ["network without unsent evidence", { errorCode: "network", error: "网络连接失败" }, false],
    ["timeout without receipt", { errorCode: "timeout" }, false],
    ["confirmed unsent", { state: "retryable_failure", errorCode: "request_not_sent" }, true],
    ["throttled", { errorCode: "throttled" }, true],
    ["provider unavailable", { errorCode: "provider_unavailable" }, true],
    ["confirmed reference preparation", { errorCode: "provider_unavailable", error: "参考图片上传失败，本次尚未开始生成。请稍后重试。" }, true],
    ["moderation", { errorCode: "moderation_input" }, false],
    ["invalid parameters", { errorCode: "invalid_params" }, false],
    ["authentication", { errorCode: "auth" }, false],
    ["quota", { errorCode: "quota_user" }, false],
    ["unknown submission overrides throttling", { stage: "submission_unknown", errorCode: "throttled" }, false],
    ["server says unknown submission", { state: "awaiting_confirmation", errorCode: "request_not_sent" }, false],
    ["server says permanently blocked", { state: "permanent_failure", errorCode: "request_not_sent" }, false],
    ["unreadable state", { state: "status_unavailable", errorCode: "request_not_sent" }, false],
    ["running original", { status: "running", errorCode: "throttled" }, false],
    ["local cancellation", { status: "cancelled" }, true],
    ["confirmed provider cancellation", { status: "cancelled", providerCancelStatus: "confirmed" }, true],
    ["pending provider cancellation", { status: "cancelled", providerCancelStatus: "requested" }, false],
    ["uncertain provider cancellation", { status: "cancelled", providerCancelStatus: "uncertain" }, false],
    ["delivery recovery", { status: "succeeded", resultState: "FAILED_RETRYABLE", errorCode: "request_not_sent" }, false],
    ["already saved", { status: "succeeded", resultState: "READY" }, false],
    ["partial outputs", { state: "partial_completed", errorCode: "throttled", outputs: [{ outputIndex: 0, mediaType: "image", resourceId: "saved" }] }, false],
] satisfies Array<[string, Partial<GenerationTask>, boolean]>) {
    test(`${name}: creation, task center and notice agree on manual retry`, () => {
        const task = { ...base, ...patch };
        expect(creationTaskFailure(task).retryable).toBe(allowed);
        expect(taskRetryBlocked(task)).toBe(!allowed);
        expect(Boolean(generationTaskRetryBlockReason(task))).toBe(!allowed);
        const html = renderToStaticMarkup(<GenerationTaskFailureNotice task={task} onRetry={() => {}} />);
        expect(/<button[^>]*>[\s\S]*?<\/svg>重新生成<\/button>/.test(html)).toBe(allowed);
    });
}

test("blocked retry gives the actionable reason instead of a generic warning", () => {
    expect(generationTaskRetryBlockReason({ ...base, errorCode: "quota_user" })).toContain("余额");
    expect(generationTaskRetryBlockReason({ ...base, stage: "submission_unknown" })).toContain("核对原任务");
    expect(generationTaskRetryBlockReason({ ...base, status: "succeeded" })).toContain("恢复保存");
    expect(generationTaskRetryBlockReason({ ...base, providerCancelStatus: "requested" })).toContain("尚未确认取消");
    expect(generationTaskRetryBlockReason({ ...base, state: "permanent_failure", errorCode: "throttled" })).toContain("服务端已禁止");
});
