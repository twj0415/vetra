import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { GenerationTaskFailureNotice } from "../src/components/generation/generation-failure-notice";
import { CreationFailure } from "../src/pages/create/creation-failure";
import { CreationMediaFailure } from "../src/pages/create/creation-media-failure";
import { CreationTaskStatus } from "../src/pages/create/creation-media-failure";
import { selectUsefulTaskLogs } from "../src/components/generation/generation-failure-dialog";
import { creationTaskFailure } from "../src/pages/create/creation-media-state";
import { formatGenerationDiagnostics, generationDiagnosticSections } from "../src/lib/generation-error";
import { explainGenerationTaskFailure } from "../src/lib/generation-task-error";
import { generationStateView } from "../src/lib/generation-state-view";
import type { GenerationTask } from "../src/services/api/task-center";
import type { TaskLog } from "../src/services/api/task-center";

for (const uncertain of [false, true]) {
    test(`media failure tile keeps diagnostics in the dialog (uncertain=${uncertain})`, () => {
        const task: GenerationTask = { id: "private-diagnostic-task", type: "canvas_image", status: "failed", stage: uncertain ? "submission_unknown" : "连接服务", errorCode: "request_not_sent", error: "未能连接服务，本次请求尚未提交", attempts: 1, createdAt: "2026-11-04", updatedAt: "2026-11-04" };
        const html = renderToStaticMarkup(<CreationMediaFailure task={task} kind="image" ratio="3:2" uncertain={uncertain} busy={false} onRetry={() => {}} onRefresh={() => {}} />);
        expect(html).toContain('class="creation-media-state" data-kind="image"');
        expect(html).toContain('aspect-ratio:3 / 2');
        expect(html).toContain('class="creation-media-status-overlay"');
        expect(html).toContain(uncertain ? "待确认" : "请求未发出");
        expect(html).toContain(uncertain ? 'aria-label="提交待确认，图片生成占位"' : 'aria-label="请求未发出，图片生成占位"');
        expect(html).not.toContain("排查信息");
        expect(html).not.toContain("private-diagnostic-task");
        expect(html).toContain('class="creation-task-status-actions" aria-label="任务操作"');
        expect(html).toContain(">查看详情</span>");
        // antd 会在两个汉字的按钮文字间插入空格。
        if (uncertain) expect(html).toContain("核 对");
        else expect(html).toContain("重 试");
    });
}

test("image task status is contained in the media placeholder and keeps details separate", () => {
    const task: GenerationTask = { id: "compact-task", type: "canvas_image", status: "failed", errorCode: "request_not_sent", error: "连接失败", attempts: 1, createdAt: "2026-11-04", updatedAt: "2026-11-04" };
    const html = renderToStaticMarkup(<CreationTaskStatus task={task} view={generationStateView("failed", { title: "生成失败", action: "details" })} compactMedia />);
    expect(html).toContain('aria-label="生成失败，图片生成占位"');
    expect(html).toContain("生成失败");
    expect(html).not.toContain("连接失败");
    expect(html).not.toContain("creation-task-status-description");
    expect(html).not.toContain("已用");
});

test("image task shows queued and generating states inside the media badge", () => {
    const task: GenerationTask = { id: "active-task", type: "canvas_image", status: "running", attempts: 1, createdAt: "2026-11-04", updatedAt: "2026-11-04" };
    for (const [kind, title] of [["queued", "正在排队"], ["generating", "正在生成图片"]] as const) {
        const html = renderToStaticMarkup(<CreationTaskStatus task={task} view={generationStateView(kind, { title })} compactMedia />);
        expect(html).toContain('class="creation-media-status-overlay"');
        expect(html).toContain(`>${title}</span>`);
        expect(html).toContain('aria-busy="true"');
        expect(html).toContain('class="creation-task-status creation-task-status-media"');
        expect(html).not.toContain("creation-task-elapsed");
    }
});

test("failure dialog groups diagnostics without repeating the summary while preserving retry protection", () => {
    const task: GenerationTask = { id: "task_dialog_123", type: "canvas_image", status: "failed", stage: "submission_unknown", error: "HTTP 502", attempts: 1, createdAt: "2026-11-04", updatedAt: "2026-11-04" };
    const { context, explanation } = explainGenerationTaskFailure(task);
    const sections = generationDiagnosticSections(formatGenerationDiagnostics(explanation, context));
    const summary = sections.find(section => section.title === "概要");
    expect(summary?.rows).toContainEqual({ label: "任务 ID", value: "task_dialog_123" });
    expect(sections.flatMap(section => section.rows.map(row => row.label))).not.toContain("原因");
    expect(sections.flatMap(section => section.rows.map(row => row.label))).not.toContain("排查信息版本");
    expect(renderToStaticMarkup(<GenerationTaskFailureNotice task={task} onRetry={() => {}} />)).not.toContain("重新生成");
});

test("failure details keep useful task logs, remove duplicates, and sanitize upstream text", () => {
    const base: TaskLog = {
        id: "log-1", taskId: "task-1", level: "info", stage: "generating", provenance: "backend",
        createdAt: "2026-11-04T10:00:00Z", summary: "上游正在生成",
    };
    const logs = selectUsefulTaskLogs([
        { ...base, id: "log-ignored", stage: "backend_event", summary: "心跳" },
        base,
        { ...base, id: "log-duplicate", createdAt: "2026-11-04T10:00:01Z" },
        { ...base, id: "log-error", level: "error", stage: "failed", summary: "HTTP 502 https://private.example/job?token=secret" },
    ]);
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({ stage: "生成中", message: "上游正在生成" });
    expect(logs[1]).toMatchObject({ level: "错误", stage: "生成失败" });
    expect(logs.map((log) => log.message).join(" ")).not.toMatch(/private\.example|token=secret/);
    expect(logs[0]?.time).toMatch(/^\d{4}\/\d{2}\/\d{2} \d{2}:00:00$/);
});

test("empty replies render a short alert with a manual retry", () => {
    const html = renderToStaticMarkup(<MemoryRouter><CreationFailure compact recordId="empty-turn" title="本次未返回内容" onRetry={() => {}} /></MemoryRouter>);
    expect(html).toContain('role="alert"><span>本次未返回内容</span>');
    expect(html).toContain("重新生成");
    expect(html).not.toContain('class="creation-failure-action"');
});

for (const kind of ["image", "video"] as const) {
    test(`${kind} uncertain results use the compact view without authorizing a retry`, () => {
        const failure = creationTaskFailure({ id: "uncertain-task", type: kind === "image" ? "canvas_image" : "canvas_video", status: "failed", stage: "submission_unknown", error: "HTTP 502", attempts: 1, createdAt: "2026-10-22", updatedAt: "2026-10-22" });
        const html = renderToStaticMarkup(<MemoryRouter><CreationFailure compact confirming={failure.uncertain} recordId="uncertain-task" title={failure.title} message={failure.message} onRetry={() => {}} /></MemoryRouter>);
        expect(html).toContain('class="creation-failure is-compact"');
        expect(html).toContain(`role="status"><span>${failure.title}</span>`);
        expect(html).toContain("暂勿重新提交");
        expect(html).toContain("查看详情");
        expect(html).not.toContain('aria-label="重试"');
        expect(html).not.toContain("记录编号");
        expect(html).not.toContain("uncertain-task");
    });
}

test("compact confirmation preserves its fallback title and blocks retry", () => {
    const html = renderToStaticMarkup(<MemoryRouter><CreationFailure compact confirming recordId="task" onRetry={() => {}} /></MemoryRouter>);
    expect(html).toContain('role="status"><span>正在确认结果</span>');
    expect(html).toContain("查看详情");
    expect(html).not.toContain('aria-label="重试"');
});

test("compact terminal failures retain the retry button and alert semantics", () => {
    const html = renderToStaticMarkup(<MemoryRouter><CreationFailure compact recordId="task" title="模型服务繁忙" message="请稍后重试" onRetry={() => {}} /></MemoryRouter>);
    expect(html).toContain('role="alert"><span>模型服务繁忙</span>');
    expect(html).toContain("重新生成");
    expect(html).toContain("查看详情");
});

test("task failure notice shares complete safe diagnostics and keeps uncertain submission out of retry", () => {
    const task = {
        id: "task_abc123",
        type: "canvas_image",
        status: "failed" as const,
        stage: "submission_unknown",
        model: "image-model-v2",
        providerRequestId: "provider-task-123",
        errorCode: "provider_submission_unknown",
        error: "HTTP 502",
        failureDiagnostics: {
            source: "upstream_http" as const,
            httpStatus: 502,
            providerCode: "gateway_timeout",
            requestId: "request-123",
            summary: "upstream failed at https://private.example/path?token=secret",
            capturedAt: "2026-10-20T00:00:59Z",
        },
        attempts: 1,
        createdAt: "2026-10-20T00:00:00Z",
        completedAt: "2026-10-20T00:01:00Z",
        updatedAt: "2026-10-20T00:01:00Z",
    };
    const html = renderToStaticMarkup(<GenerationTaskFailureNotice task={task} compact onRetry={() => {}} />);
    expect(html).toContain('role="status"');
    expect(html).toContain("提交结果尚未确认，上游任务可能仍在执行");
    expect(html).not.toContain("重新生成");
    expect(html).toContain("查看排查信息与操作");
    expect(html).toContain("任务 ID：task_abc123");
    expect(html).toContain("模型：image-model-v2");
    expect(html).toContain("请求 ID：request-123");
    expect(html).toContain("HTTP 状态：502");
    expect(html).not.toMatch(/private\.example|token=secret/);
});
