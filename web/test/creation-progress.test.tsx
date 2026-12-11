import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import type { PendingCreationGeneration } from "../src/services/assistant-attachments";
import { CreationGenerationRecord, summarizeCreationBatch } from "../src/pages/create/creation-generation-record";
import { CreationProgress, CreationRecovery } from "../src/pages/create/creation-progress";

test("recovery presents a neutral status and keeps the diagnostic identifier out of visible text", () => {
    const html = renderToStaticMarkup(<CreationRecovery recordId="internal-turn-identifier" />);
    expect(html).toContain('role="status"');
    expect(html).toContain("连接断了一下，正在确认进度");
    expect(html).toContain("先不要重复提交");
    expect(html).toContain('aria-label="复制诊断编号"');
    expect(html).not.toContain("internal-turn-identifier");
    expect(html).not.toContain("记录编号");
    expect(html).not.toContain("creation-failure");
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('aria-label="重试"');
});

test("recovery preserves a specific status-read error for the user", () => {
    const html = renderToStaticMarkup(<CreationRecovery message="暂时无法读取进度，正在重连。" />);
    expect(html).toContain("暂时无法读取进度，正在重连。");
    expect(html).not.toContain("原请求还在确认中");
});

test("batch summary keeps partial and unknown child states visible", () => {
    const base = { id: "task", type: "image", prompt: "x", attempts: 1, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" } as const;
    const ready = { ...base, id: "ready", status: "succeeded" as const, resultState: "READY" as const };
    const running = { ...base, id: "running", status: "running" as const, stage: "generating" };
    const retrieving = { ...base, id: "retrieving", status: "running" as const, stage: "正在取回生成结果" };
    expect(summarizeCreationBatch([ready, running]).label).toBe("1 项已完成 · 1 项正在生成图片");
    expect(summarizeCreationBatch([{ ...running, type: "video" }], "video").label).toBe("1 项正在生成视频");
    expect(summarizeCreationBatch([ready, retrieving]).label).toBe("1 项已完成 · 1 项生成好了，正在取回");
    expect(summarizeCreationBatch([ready, undefined]).label).toBe("1 项已完成 · 1 项状态待确认");
    expect(summarizeCreationBatch([ready]).label).toBe("全部完成");
    expect(summarizeCreationBatch([undefined, undefined]).label).toBe("正在读取每项状态");
});

test("submitting generation shows requested media frames with one overall status", () => {
    const pending: PendingCreationGeneration = {
        requestId: "pending-batch", conversationId: "conversation", text: "做四张海报", attachments: [], skills: [],
        kind: "image", phase: "submitting", createdAt: new Date().toISOString(),
        preferences: { requestId: "pending-batch", model: "model", count: 4, options: { size: "1:1" } },
    };
    const html = renderToStaticMarkup(<MemoryRouter><CreationGenerationRecord pending={pending} onContinue={() => {}} onReuse={() => {}} onRecovered={() => {}} /></MemoryRouter>);
    expect(html.match(/class="creation-generation-results"/g)).toHaveLength(1);
    expect(html.match(/class="creation-generation-item"/g) || []).toHaveLength(4);
    expect(html.match(/class="creation-media-state"/g) || []).toHaveLength(4);
    // 状态只在执行流程那一行出现一次；框里只有占位动效，不重复文字。
    expect(html.match(/class="assistant-process"/g) || []).toHaveLength(1);
    expect(html.match(/class="assistant-process-label"[^>]*>正在提交图片任务</g) || []).toHaveLength(1);
    expect(html).not.toContain("creation-media-status-overlay");
    expect(html.match(/class="creation-media-pending-copy"/g) || []).toHaveLength(0);
    expect(html).not.toContain("creation-media-status-badge");
    expect(html).toContain('class="creation-generation-gallery"');
    expect(html).not.toContain('class="creation-generation-metadata"');
    expect(html).not.toContain("总耗时");
    expect(html).not.toContain("creation-image-progress");
    expect(html).not.toContain("次提交");
});

test("dispatched pending batch preserves media slots while awaiting receipts", () => {
    const pending: PendingCreationGeneration = {
        requestId: "pending-batch", conversationId: "conversation", text: "做四张海报", attachments: [], skills: [],
        kind: "image", phase: "submitting", requestDispatched: true, createdAt: new Date().toISOString(),
        preferences: { requestId: "pending-batch", model: "model", count: 4, options: { size: "1:1" } },
    };
    const html = renderToStaticMarkup(<MemoryRouter><CreationGenerationRecord pending={pending} onContinue={() => {}} onReuse={() => {}} onRecovered={() => {}} /></MemoryRouter>);
    expect(html.match(/class="creation-generation-item"/g) || []).toHaveLength(4);
    expect(html.match(/class="creation-media-state"/g) || []).toHaveLength(4);
    expect(html).toContain('class="creation-generation-gallery"');
    expect(html).toContain("图片生成占位");
});
test("history renders one ordered result group for one creative operation", () => {
    const html = renderToStaticMarkup(<MemoryRouter><CreationGenerationRecord detail={{
        run: { id: "run-1", conversationId: "conversation", revision: 1, status: "submitted", createdAt: "2026-01-01T00:00:00Z", state: { id: "draft-1", conversationId: "conversation", expectedRevision: 1, kind: "image", prompt: "海报", count: 2, options: { size: "16:9" }, references: [] } },
        submissions: [
            { id: "submission-2", itemKey: "chat:01", taskId: "task-2" },
            { id: "submission-1", itemKey: "chat:00", taskId: "task-1" },
        ],
    }} onContinue={() => {}} onReuse={() => {}} onRecovered={() => {}} /></MemoryRouter>);
    expect(html.match(/class="creation-generation-results"/g)).toHaveLength(1);
    expect(html.match(/class="creation-generation-item"/g)).toHaveLength(2);
    expect(html.indexOf('data-task-id="task-1"')).toBeLessThan(html.indexOf('data-task-id="task-2"'));
    expect(html).toContain('aria-label="第 1 张图片"');
    expect(html).toContain('aria-label="第 2 张图片"');
    expect(html).not.toContain("次提交");
    expect(html).not.toContain("次提交");
    expect(html).not.toContain("生成完成时间");
    expect(html).not.toContain("creation-message-time");
    expect(html).not.toContain("creation-generation-item-heading");
});

test("completed batch shows elapsed once in the header and only the end time below the gallery", () => {
    const tasks = ["2026-01-01T00:00:10Z", "2026-01-01T00:00:12Z"].map((completedAt, index) => ({
        id: `image-${index + 1}`, type: "canvas_image", status: "succeeded" as const, prompt: "海报", attempts: 1,
        createdAt: "2026-01-01T00:00:00Z", updatedAt: completedAt, completedAt, resultState: "READY" as const,
        outputs: [{ outputIndex: 0, mediaType: "image" as const, resourceId: `image-resource-${index + 1}` }],
    }));
    const galleryEnd = 'class="creation-generation-gallery"';
    const html = renderToStaticMarkup(<MemoryRouter><CreationGenerationRecord detail={{
        run: { id: "image-batch", conversationId: "conversation", revision: 1, status: "submitted", createdAt: "2026-01-01T00:00:00Z", state: { id: "draft", conversationId: "conversation", expectedRevision: 1, kind: "image", prompt: "海报", count: 2, references: [] } },
        submissions: tasks.map((task, index) => ({ id: `submission-${index}`, itemKey: `chat:0${index}`, taskId: task.id, task })),
    }} onContinue={() => {}} onReuse={() => {}} onRecovered={() => {}} /></MemoryRouter>);
    const metadataIndex = html.indexOf('aria-label="生成结束时间"');
    expect(metadataIndex).toBeGreaterThan(html.indexOf(galleryEnd));
    expect(html.match(/class="creation-generation-metadata"/g)).toHaveLength(1);
    // 耗时只在顶部那一行；底部不再出现耗时。
    expect(html.match(/class="creation-task-elapsed"/g) || []).toHaveLength(0);
    expect(html).toContain(">已完成<"); expect(html).toContain(">12 秒<");
    expect(html.match(/class="creation-message-time"/g)).toHaveLength(1);
    expect(html).toContain('dateTime="2026-01-01T00:00:12.000Z"');
    expect(html).not.toContain("creation-media-status-badge");
    expect(html).not.toContain("creation-chat-thinking");
});

test("retained request snapshot renders real task receipts instead of preparation", () => {
    const pending: PendingCreationGeneration = {
        requestId: "retained", conversationId: "conversation", text: "原始要求", attachments: [], skills: [],
        kind: "image", phase: "submitting", createdAt: "2026-01-01T00:00:00Z",
        preferences: { requestId: "retained", model: "model", count: 4, options: {} },
    };
    const html = renderToStaticMarkup(<MemoryRouter><CreationGenerationRecord pending={pending} detail={{
        run: { id: "accepted", conversationId: "conversation", revision: 1, status: "submitted", createdAt: pending.createdAt, state: { id: "accepted", conversationId: "conversation", expectedRevision: 1, kind: "image", prompt: "整理后要求", count: 4, references: [] } },
        submissions: Array.from({ length: 4 }, (_, index) => ({ id: `submission-${index}`, taskId: `accepted-${index}` })),
    }} onContinue={() => {}} onReuse={() => {}} onRecovered={() => {}} /></MemoryRouter>);
    for (let index = 0; index < 4; index++) expect(html).toContain(`data-task-id="accepted-${index}"`);
    expect(html).not.toContain('data-task-id=""');
    expect(html).not.toContain("creation-pending-generation");
    expect(html).not.toContain("creation-media-status-overlay");
    expect(html.match(/class="assistant-process"/g) || []).toHaveLength(1);
    expect(html.match(/class="creation-media-pending-copy"/g) || []).toHaveLength(0);
    expect(html).toContain("原始要求");
});

test("preparation keeps one elapsed indicator outside the live announcement", () => {
    const html = renderToStaticMarkup(<CreationProgress title="正在理解你的需求" startedAt={new Date(Date.now() - 10_000).toISOString()} />);
    expect(html).toContain("正在理解你的需求");
    expect(html).toContain('aria-label="已用时长');
    expect(html).not.toContain("总耗时");
    expect(html.match(/class="creation-task-elapsed"/g)).toHaveLength(1);
    expect(html).toMatch(/class="creation-progress-heading"><span class="creation-chat-thinking" role="status">[\s\S]*?<\/span><span class="creation-task-elapsed"/);
    expect(html).not.toContain('class="creation-generation-metadata"');
});

// The record appears only once preparation decided to generate; until the
// request phase catches up, it reads as submitting the task.
const phaseTitles = {
    sending: "正在提交",
    preparing: "正在提交",
    submitting: "正在提交",
    reconciling: "连接断了一下，正在确认进度",
} satisfies Record<PendingCreationGeneration["phase"], string>;

for (const kind of ["image", "video"] as const) {
    for (const phase of Object.keys(phaseTitles) as PendingCreationGeneration["phase"][]) {
        test(`${kind} ${phase} shows frames only once submission begins`, () => {
            const pending: PendingCreationGeneration = {
                requestId: "pending-request", conversationId: "conversation", text: "创作要求", attachments: [], skills: [],
                kind, phase, createdAt: new Date(Date.now() - 10_000).toISOString(),
                preferences: { requestId: "pending-request", model: "model", count: 1, options: { size: "16:9" } },
            };
            const html = renderToStaticMarkup(<MemoryRouter><CreationGenerationRecord pending={pending} onContinue={() => {}} onReuse={() => {}} onRecovered={() => {}} /></MemoryRouter>);
            expect(html).toContain("creation-pending-generation");
            expect(html.match(/class="creation-media-state"/g) || []).toHaveLength(phase === "submitting" ? 1 : 0);
            expect(html).not.toContain("creation-failure");
            expect(html).not.toContain("creation-image-progress");
            expect(html).not.toContain('class="creation-generation-metadata"');
            expect(html).not.toContain("creation-media-status-overlay");
            const expectedTitle = phase === "reconciling" ? phaseTitles[phase] : `正在提交${kind === "image" ? "图片" : "视频"}任务`;
            // 可见文字只出现一次（另有一份给屏幕阅读器播报，一份是标题悬停全文）。
            expect(html.match(new RegExp(`>${expectedTitle}<`, "g")) || []).toHaveLength(phase === "reconciling" ? 1 : 2);
            if (phase !== "reconciling") expect(html.match(new RegExp(`class="assistant-process-label"[^>]*>${expectedTitle}<`, "g")) || []).toHaveLength(1);
        });
    }

    test(`${kind} preserves a media frame after request dispatch`, () => {
        const pending: PendingCreationGeneration = {
            requestId: "pending-request", conversationId: "conversation", text: "创作要求", attachments: [], skills: [],
            kind, phase: "submitting", requestDispatched: true, createdAt: new Date().toISOString(),
            preferences: { requestId: "pending-request", model: "model", count: 1, options: { size: "16:9" } },
        };
        const html = renderToStaticMarkup(<MemoryRouter><CreationGenerationRecord pending={pending} onContinue={() => {}} onReuse={() => {}} onRecovered={() => {}} /></MemoryRouter>);
        expect(html.match(/class="creation-media-state"/g) || []).toHaveLength(1);
        expect(html).toContain(kind === "image" ? "图片生成占位" : "视频生成占位");
        expect(html).toContain("aspect-ratio:16 / 9");
    });

    test(`${kind} recovery replaces the preparation label with one progress message`, () => {
        const pending: PendingCreationGeneration = {
            requestId: "pending-request", conversationId: "conversation", text: "创作要求", attachments: [], skills: [],
            kind, phase: "preparing", requestDispatched: true, createdAt: new Date().toISOString(),
            preferences: { requestId: "pending-request", model: "model", count: 1, options: {} },
        };
        const html = renderToStaticMarkup(<MemoryRouter><CreationGenerationRecord pending={pending} recovering recoveryRecordId="internal-turn" onContinue={() => {}} onReuse={() => {}} onRecovered={() => {}} /></MemoryRouter>);
        expect(html.match(/连接断了一下，正在确认进度/g)).toHaveLength(1);
        expect(html).not.toContain("正在提交生成任务");
        expect(html).not.toContain("internal-turn");
        expect(html.match(/class="creation-media-state"/g) || []).toHaveLength(0);
        expect(html).not.toContain(kind === "image" ? "图片生成占位" : "视频生成占位");
        expect(html.match(/class="creation-task-elapsed"/g) || []).toHaveLength(1);
    });
}

test("a work counts as done only once the browser can show it; link-only results wait for saving", async () => {
    const { summarizeCreationBatch, creationTaskDisplayable } = await import("../src/pages/create/creation-generation-record");
    const base = { type: "canvas_image", prompt: "海报", attempts: 1, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:25Z", completedAt: "2026-01-01T00:00:25Z" };
    const linkOnly = { ...base, id: "a", status: "succeeded" as const, resultState: "PENDING_MATERIALIZATION" as const,
        resultJson: JSON.stringify({ images: [{ dataUrl: "https://example.test/a.png" }] }),
        outputs: [{ outputIndex: 0, mediaType: "image" as const, providerArtifactRef: "https://example.test/a.png" }] };
    const inline = { ...linkOnly, id: "b", resultJson: JSON.stringify({ images: [{ dataUrl: "data:image/png;base64,AAAA" }] }),
        outputs: [{ outputIndex: 0, mediaType: "image" as const }] };
    const saved = { ...linkOnly, id: "c", resultState: "READY" as const, outputs: [{ outputIndex: 0, mediaType: "image" as const, resourceId: "r1", materializedAssetId: "asset" }] };
    const failedSave = { ...linkOnly, id: "d", resultState: "FAILED_RETRYABLE" as const };
    expect(creationTaskDisplayable(linkOnly)).toBe(false);
    expect(creationTaskDisplayable(inline)).toBe(true);
    expect(creationTaskDisplayable(saved)).toBe(true);
    // 只有上游链接：还在取回，不算完成。
    expect(summarizeCreationBatch([linkOnly, saved])).toMatchObject({ completed: 1, active: 1, retrieving: 1 });
    // 带图片本体：模型一返回就算完成，不等存库。
    expect(summarizeCreationBatch([inline, saved])).toMatchObject({ completed: 2, active: 0 });
    // 存库失败仍要用户处理。
    expect(summarizeCreationBatch([saved, failedSave])).toMatchObject({ completed: 1, attention: 1 });
});
