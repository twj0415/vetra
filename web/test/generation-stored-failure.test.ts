import { describe, expect, test } from "bun:test";
import { explainStoredFailure } from "../src/lib/generation-error";
import { explainGenerationTaskFailure } from "../src/lib/generation-task-error";
import type { GenerationTask } from "../src/services/api/task-center";

const task = (patch: Partial<GenerationTask>): GenerationTask => ({ id: "task-structured", type: "canvas_image", status: "failed", prompt: "p", attempts: 1, createdAt: "2026-11-12T00:00:00Z", updatedAt: "2026-11-12T00:00:01Z", ...patch });

describe("stored structured failure", () => {
    test("structured failure wins over stale error text", () => {
        const { explanation } = explainGenerationTaskFailure(task({
            errorCode: "invalid_params",
            error: "模型不接受当前参数。请检查模型、尺寸、时长、格式或数量后重试。",
            failure: { version: 1, category: "moderation_output", basis: "keyword", providerCode: "GPT_IMAGE_UPSTREAM_ERROR", providerMessage: "非常抱歉，生成的图片可能违反了我们的内容政策。", httpStatus: 400 },
        }));
        expect(explanation.category).toBe("moderation_output");
        expect(explanation.short).toBe("结果未过审核");
        expect(explanation.providerMessage).toContain("内容政策");
        expect(explanation.reason).not.toContain("尺寸");
        expect(explanation.blockManualRetry).toBe(true);
    });
    test("status-only rejection uses the neutral fallback copy", () => {
        const failure = explainStoredFailure({ version: 1, category: "invalid_params", basis: "status", providerMessage: "您的请求包含不明内容", httpStatus: 400 });
        expect(failure.short).toBe("请求被拒绝");
        expect(failure.reason).toBe("模型服务拒绝了本次请求");
    });
    test("rule-specific copy saved on the task is shown as-is", () => {
        const failure = explainStoredFailure({ version: 1, category: "invalid_params", basis: "rule", reason: "参考素材时长不符合模型要求", action: "请将素材调整为 1.8–30.2 秒后重新提交" });
        expect(failure.reason).toBe("参考素材时长不符合模型要求");
        expect(failure.action).toContain("1.8–30.2");
    });
    test("submission uncertainty is never unlocked by stored copy", () => {
        const { explanation } = explainGenerationTaskFailure(task({ stage: "submission_unknown", failure: { version: 1, category: "provider_unavailable", basis: "status", retryable: true } }));
        expect(explanation.uncertain).toBe(true);
        expect(explanation.blockManualRetry).toBe(true);
        expect(explanation.retryable).toBe(false);
    });
    test("unknown category from a newer backend degrades to unknown", () => {
        expect(explainStoredFailure({ version: 2, category: "brand_new_category" }).category).toBe("unknown");
    });
    test("legacy tasks without a structured failure still classify from text", () => {
        const { explanation } = explainGenerationTaskFailure(task({ error: "请求过于频繁。请稍后再试。" }));
        expect(explanation.category).toBe("throttled");
    });
});

describe("keywords refine display only", () => {
    test("keyword moderation keeps the same submission decision as the bare rejection", async () => {
        const { explainGenerationError } = await import("../src/lib/generation-error");
        const body = { error: { code: "GPT_IMAGE_UPSTREAM_ERROR", message: "非常抱歉，生成的图片可能违反了关于裸露、色情或情色内容的防护限制。" } };
        const keyword = explainGenerationError({ status: 400, data: body });
        const bare = explainGenerationError({ status: 400, data: { error: { code: "GPT_IMAGE_UPSTREAM_ERROR", message: "opaque" } } });
        expect(keyword.category).toBe("moderation_output");
        expect(keyword.short).toBe("结果未过审核");
        expect(keyword.uncertain).toBe(bare.uncertain);
        expect(keyword.uncertain).toBe(false);
        // 审核类只会更保守：禁止原样重发。
        expect(keyword.blockManualRetry).toBe(true);
    });
    test("stored policy category drives retry flags", () => {
        const failure = explainStoredFailure({ version: 1, category: "moderation_output", policyCategory: "invalid_params", basis: "keyword" });
        expect(failure.short).toBe("结果未过审核");
        expect(failure.uncertain).toBe(false);
        expect(failure.blockManualRetry).toBe(true);
    });
});
