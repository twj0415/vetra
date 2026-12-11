import { describe, expect, test } from "bun:test";

import {
    formatGenerationElapsed,
    generationProgressDisplay,
    generationTaskNeedsDeliveryRecovery,
    generationTaskShowsProgress,
    generationTaskStageLabel,
    generationTaskStatusLabel,
    GENERATION_PROGRESS_STALL_MS,
    GENERATION_VIDEO_EXPECTATION,
    trackGenerationProgressChange,
} from "@/lib/generation-task-display";

const start = 1_000_000;

test("delivery states describe saved work and keep recovery separate from generation retry", () => {
    const paused = { status: "succeeded", stage: "delivery_paused", resultState: "FAILED_RETRYABLE" } as const;
    expect(generationTaskNeedsDeliveryRecovery(paused)).toBe(true);
    expect(generationTaskStatusLabel(paused)).toBe("作品待保存");
    expect(generationTaskStageLabel(paused)).toContain("可单独重试保存");
    expect(generationTaskShowsProgress(paused)).toBe(false);

    expect(generationTaskStatusLabel({ status: "succeeded", resultState: "READY" })).toBe("作品已保存");
    expect(generationTaskStatusLabel({ status: "succeeded", resultState: "MATERIALIZING" })).toBe("作品保存中");
    expect(generationTaskNeedsDeliveryRecovery({ status: "succeeded", resultState: "FAILED_PERMANENT" })).toBe(false);
});

test("stage labels translate known internal stages and safely fall back for unknown values", () => {
    expect(generationTaskStageLabel({ status: "running", stage: "正在取回生成结果" })).toBe("正在取回作品");
    expect(generationTaskStageLabel({ status: "running", stage: "future_internal_stage" })).toBe("生成中");
});

test("server lifecycle states provide one stable status and one readable activity", () => {
    expect(generationTaskStatusLabel({ status: "running", state: "preparing" })).toBe("准备中");
    expect(generationTaskStageLabel({ status: "running", state: "preparing" })).toBe("正在整理并核对生成请求");
    expect(generationTaskStatusLabel({ status: "failed", state: "awaiting_confirmation" })).toBe("提交结果待确认");
    expect(generationTaskStageLabel({ status: "failed", state: "awaiting_confirmation" })).toContain("避免重复创建");
    expect(generationTaskStatusLabel({ status: "succeeded", state: "partial_completed" })).toBe("部分完成");
    expect(generationTaskStatusLabel({ status: "text_replay", state: "upstream_processing" })).toBe("上游处理中");
});

describe("generation progress display", () => {
    test("a freshly changed percentage draws the real bar", () => {
        const record = trackGenerationProgressChange(undefined, 50, start);
        const view = generationProgressDisplay({ status: "running", progress: 50, progressChangedAt: record.changedAt, now: start + 5_000, isVideo: true });
        expect(view).toEqual({ bar: "determinate", percent: 50, expectation: GENERATION_VIDEO_EXPECTATION });
    });

    test("a percentage unchanged for 60 s switches to the indeterminate bar and hides the number", () => {
        let record = trackGenerationProgressChange(undefined, 50, start);
        record = trackGenerationProgressChange(record, 50, start + 30_000);
        expect(record.changedAt).toBe(start);
        const justBefore = generationProgressDisplay({ status: "running", progress: 50, progressChangedAt: record.changedAt, now: start + GENERATION_PROGRESS_STALL_MS - 1, isVideo: true });
        expect(justBefore.bar).toBe("determinate");
        const stalled = generationProgressDisplay({ status: "running", progress: 50, progressChangedAt: record.changedAt, now: start + GENERATION_PROGRESS_STALL_MS, isVideo: true });
        expect(stalled).toEqual({ bar: "indeterminate", percent: null, expectation: GENERATION_VIDEO_EXPECTATION });
    });

    test("a new percentage after a stall goes back to the real bar", () => {
        const stale = trackGenerationProgressChange(undefined, 50, start);
        const moved = trackGenerationProgressChange(stale, 60, start + 120_000);
        expect(moved.changedAt).toBe(start + 120_000);
        const view = generationProgressDisplay({ status: "running", progress: 60, progressChangedAt: moved.changedAt, now: start + 121_000, isVideo: false });
        expect(view.bar).toBe("determinate");
        expect(view.percent).toBe(60);
    });

    test("non-video tasks get no expectation line", () => {
        const view = generationProgressDisplay({ status: "running", progress: 50, progressChangedAt: start, now: start + 120_000, isVideo: false });
        expect(view.expectation).toBeNull();
        expect(view.bar).toBe("indeterminate");
    });

    test("no real percentage means no bar and no invented number", () => {
        const view = generationProgressDisplay({ status: "running", progress: null, now: start, isVideo: true });
        expect(view).toEqual({ bar: "none", percent: null, expectation: GENERATION_VIDEO_EXPECTATION });
    });

    test("terminal states are unaffected by the stall rule and show no expectation", () => {
        for (const status of ["succeeded", "failed", "cancelled"] as const) {
            const view = generationProgressDisplay({ status, progress: 50, progressChangedAt: start, now: start + 600_000, isVideo: true });
            expect(view).toEqual({ bar: "determinate", percent: 50, expectation: null });
        }
    });

    test("elapsed time reads as minutes and seconds", () => {
        expect(formatGenerationElapsed(-5)).toBe("0 秒");
        expect(formatGenerationElapsed(42_000)).toBe("42 秒");
        expect(formatGenerationElapsed(192_000)).toBe("3 分 12 秒");
        expect(formatGenerationElapsed(3_900_000)).toBe("1 小时 5 分");
    });
});
