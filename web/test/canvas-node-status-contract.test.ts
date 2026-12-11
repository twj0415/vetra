import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const nodeSource = readFileSync(new URL("../src/components/canvas/canvas-node.tsx", import.meta.url), "utf8");
const contentSource = readFileSync(new URL("../src/components/canvas/canvas-node-content.tsx", import.meta.url), "utf8");
// 失败卡片和任务面板共用同一份失败操作判定，重试文案在这里。
const failureActionsSource = readFileSync(new URL("../src/lib/canvas/canvas-node-failure-actions.ts", import.meta.url), "utf8");
const stateCardSource = readFileSync(new URL("../src/components/canvas/canvas-node-state-card.tsx", import.meta.url), "utf8");

test("canvas nodes expose a stable generation status for visual audits", () => {
    expect(nodeSource).toContain('data-node-status={data.metadata?.status || "idle"}');
    expect(nodeSource).toContain("data-task-id={data.metadata?.taskId || undefined}");
    expect(nodeSource).toContain("data-task-cancellable=");
    expect(contentSource).toContain("CanvasNodeStateCard");
    expect(nodeSource).not.toContain("<NodeStatusBadge");
    expect(stateCardSource).toContain('data-group={view.group}');
});

test("loading and error states keep user recovery actions available", () => {
    expect(stateCardSource).toContain("onOpenTaskDetails?.(node)");
    expect(stateCardSource).toContain("onCancelTask?.(node)");
    expect(contentSource).toContain("canvasNodeStateView(node)");
    expect(failureActionsSource).toContain("重新生成");
});
