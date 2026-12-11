import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SessionManager } from "@earendil-works/pi-coding-agent";

import { toolOperationId } from "./session-identity.mjs";

const serverSource = readFileSync(new URL("./server.mjs", import.meta.url), "utf8");
const ownerSource = readFileSync(new URL("./session-owner.mjs", import.meta.url), "utf8");

describe("写操作身份", () => {
    test("相同调用号在不同会话里得到不同幂等键", () => {
        const first = toolOperationId("durable:sess-A", "call-1");
        const second = toolOperationId("durable:sess-B", "call-1");

        expect(first).toBe("durable:sess-A:call-1");
        expect(second).toBe("durable:sess-B:call-1");
        expect(first).not.toBe(second);
    });

    test("会话和调用标识两端的空白不会进入键值", () => {
        expect(toolOperationId("  durable:sess-A  ", "  call-3  ")).toBe("durable:sess-A:call-3");
    });

    test("调用标识缺失时使用备用标识", () => {
        expect(toolOperationId("durable:sess-A", "", "retry-4")).toBe("durable:sess-A:retry-4");
        expect(toolOperationId("durable:sess-A", "   ", " retry-5 ")).toBe("durable:sess-A:retry-5");
    });

    test("缺少会话前缀时仍保留固定的两段格式", () => {
        expect(toolOperationId("", "call-1", "fallback")).toBe(":call-1");
        expect(toolOperationId(undefined, "", "fallback")).toBe(":fallback");
    });

    test("持久会话和同一调用标识可重复生成相同幂等键", () => {
        const beforeRestart = toolOperationId("durable:sess-A", "call-9");
        const afterRestart = toolOperationId("durable:sess-A", "call-9");
        expect(afterRestart).toBe(beforeRestart);
    });

    test("宿主不用进程级全局保存会话身份与持久化状态", () => {
        expect(serverSource).not.toContain("let sessionIdentity");
        expect(serverSource).not.toContain("let persistenceState");
        expect(ownerSource).not.toContain("let sessionIdentity");
        expect(serverSource).toContain("persistence:entry.persistence");
    });
});

/**
 * 用官方 SessionManager 做真实 create → 重新 open 往返，验证旧 JSONL 历史
 * 仍能按 session id 稳定找回。这不是纯函数测试：它真的经过 SDK 的持久化路径。
 */
describe("旧 JSONL 会话历史按 id 找回", () => {
    test("create → list → open 得到同一 session id", async () => {
        const sessionDir = mkdtempSync(join(tmpdir(), "vetra-session-id-"));
        const cwd = mkdtempSync(join(tmpdir(), "vetra-session-cwd-"));

        const created = SessionManager.create(cwd, sessionDir);
        const createdId = created.getSessionId();
        created.appendMessage({ role: "user", content: [{ type: "text", text: "身份核对" }] });
        created.appendMessage({ role: "assistant", content: [{ type: "text", text: "收到" }] });

        // 宿主读取路径：list 找出会话文件，再 open 同一条会话。
        const known = await SessionManager.list(cwd, sessionDir);
        expect(known.length).toBeGreaterThan(0);
        const target = [...known].sort((a, b) => String(b.modified ?? "").localeCompare(String(a.modified ?? "")))[0];
        const file = target.path || SessionManager.findById(cwd, target.id, sessionDir);
        expect(file).toBeTruthy();
        const reopened = SessionManager.open(file, sessionDir, cwd);

        expect(reopened.getSessionId()).toBe(createdId);
    });
});
