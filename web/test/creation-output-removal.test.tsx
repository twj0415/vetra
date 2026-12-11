import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { CreationTaskResult } from "../src/pages/create/creation-result";
import { CreationGenerationRecord, summarizeCreationBatch } from "../src/pages/create/creation-generation-record";
import { creationTaskMedia, creationTaskOutputDelivery, mergeCreationTask } from "../src/pages/create/creation-media-state";
import type { GenerationTask } from "../src/services/api/task-center";
import { creationChatApi } from "../src/services/api/creation-chat";
import { apiClient } from "../src/services/api/request";
import { captureUserScope, UserScopeAbandonedError } from "../src/lib/user-scope-guard";
import { getActiveUserScope, setActiveUserScope } from "../src/lib/user-scope";

const task = (patch: Partial<GenerationTask> = {}): GenerationTask => ({ id: "task", type: "canvas_image", status: "succeeded", prompt: "海报", attempts: 1, createdAt: "2026-10-20T00:00:00Z", updatedAt: "2026-10-20T00:00:10Z", resultState: "READY", ...patch });

test("removed outputs never fall back to supplier media or delivery progress", () => {
    const value = task({ outputs: [{ outputIndex: 0, mediaType: "image", removed: true }, { outputIndex: 1, mediaType: "image", resourceId: "kept", materializedAssetId: "asset" }], resultJson: JSON.stringify({ images: [{ url: "https://example.test/removed.png" }, { url: "https://example.test/kept.png" }] }) });
    expect(creationTaskMedia(value).media).toEqual([{ outputIndex: 1, kind: "image", storageKey: "resource:kept", assetId: "asset" }]);
    expect(creationTaskOutputDelivery(value, 0)).toBeUndefined();
});

test("stale polling and newer delivery receipts cannot restore a removed slot", () => {
    const removed = task({ outputs: [{ outputIndex: 0, mediaType: "image", removed: true }] });
    const stale = task({ updatedAt: "2026-10-20T00:00:05Z", outputs: [{ outputIndex: 0, mediaType: "image", resourceId: "old", materializedAssetId: "old" }] });
    expect(mergeCreationTask(removed, stale)).toBe(removed);
    const later = mergeCreationTask(removed, { ...stale, updatedAt: "2026-10-20T00:00:15Z" });
    expect(later?.outputs?.[0].removed).toBe(true);
    expect(creationTaskMedia(later).media).toEqual([]);
    expect(mergeCreationTask(stale, removed)?.outputs?.[0].removed).toBe(true);
    expect(mergeCreationTask(removed, task({ id: "another-task" }))?.id).toBe("another-task");
});

test("removed items retain their original positions after a history reload", () => {
    const value = task({ outputs: [{ outputIndex: 1, mediaType: "image", removed: true }, { outputIndex: 0, mediaType: "image", removed: true }], resultJson: '{"images":[{"url":"https://example.test/a"},{"url":"https://example.test/b"}]}' });
    const html = renderToStaticMarkup(<MemoryRouter><CreationTaskResult taskId={value.id} initialTask={value} /></MemoryRouter>);
    expect(html).toContain('data-count="2"');
    expect(html).toContain('data-output-index="0"');
    expect(html.indexOf('data-output-index="0"')).toBeLessThan(html.indexOf('data-output-index="1"'));
    expect(html.match(/作品已移除/g)).toHaveLength(2);
    expect(html).not.toContain("任务结束但没有可用结果");
    expect(html).not.toContain("example.test");
});

test("batch history projects partial failure from the parent detail immediately", () => {
    const ready = task({ id: "ready", completedAt: "2026-10-20T00:00:10Z" });
    const failed = task({ id: "failed", status: "failed", resultState: "NOT_AVAILABLE", completedAt: "2026-10-20T00:00:12Z" });
    const html = renderToStaticMarkup(<MemoryRouter><CreationGenerationRecord detail={{ run: { id: "run", conversationId: "conversation", revision: 1, status: "submitted", createdAt: "2026-10-20T00:00:00Z", state: { id: "draft", conversationId: "conversation", expectedRevision: 1, kind: "image", prompt: "海报", count: 2, references: [] } }, submissions: [{ id: "b", itemKey: "chat:01", taskId: failed.id, task: failed }, { id: "a", itemKey: "chat:00", taskId: ready.id, task: ready }] }} onContinue={() => {}} onReuse={() => {}} onRecovered={() => {}} /></MemoryRouter>);
    expect(html).toContain("部分完成");
    expect(html).toContain("1 项已完成");
    expect(html).toContain("1 项失败或已取消");
    expect(html).not.toContain("正在读取每项状态");
    expect(html.indexOf('data-task-id="ready"')).toBeLessThan(html.indexOf('data-task-id="failed"'));
});

test("batch summary preserves removed and pending-save outcomes", () => {
    const removed = task({ outputs: [{ outputIndex: 0, mediaType: "image", removed: true }] });
    const attention = task({ resultState: "FAILED_RETRYABLE" });
    expect(summarizeCreationBatch([removed, removed]).label).toBe("作品已全部移除");
    expect(summarizeCreationBatch([removed, attention]).label).toBe("部分完成 · 1 项作品待恢复保存 · 1 项已移除");
});

test("single-output removal uses the scoped DELETE endpoint and rejects a changed owner", async () => {
    const previousAdapter = apiClient.defaults.adapter, previousScope = getActiveUserScope();
    const expected = captureUserScope(); let calls = 0;
    apiClient.defaults.adapter = async config => {
        calls++;
        expect(config.method).toBe("delete");
        expect(config.url).toBe("/creation-runs/run%2Fid/submissions/sub%2Fid/outputs/1");
        expect(config).toHaveProperty("expectedScope", expected);
        return { config, status: 200, statusText: "OK", headers: {}, data: { code: 0, msg: "", data: task() } };
    };
    try {
        expect((await creationChatApi.removeOutput("run/id", "sub/id", 1, expected)).id).toBe("task");
        setActiveUserScope("different-owner");
        await expect(creationChatApi.removeOutput("run/id", "sub/id", 1, expected)).rejects.toBeInstanceOf(UserScopeAbandonedError);
        expect(calls).toBe(1);
    } finally { apiClient.defaults.adapter = previousAdapter; setActiveUserScope(previousScope); }
});
