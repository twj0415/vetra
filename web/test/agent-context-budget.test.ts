import { describe, expect, test } from "bun:test";

import { assertAgentExchangeBudget, budgetAgentHistory } from "../src/lib/canvas/agent-context-budget";
import type { AiTextMessage, ResponseInputMessage } from "../src/services/api/image-contracts";

describe("agent context budgets", () => {
    test("keeps system messages and the current turn while dropping oldest complete turns", () => {
        const system: AiTextMessage = { role: "system", content: "base instructions" };
        const history: AiTextMessage[] = [
            { role: "user", content: "old turn ".repeat(25_000) },
            { role: "assistant", content: "old response" },
            { role: "system", content: "persistent system context" },
            { role: "user", content: "recent question" },
            { role: "assistant", content: "recent answer" },
        ];
        const current: AiTextMessage = { role: "user", content: "current request" };

        const result = budgetAgentHistory(system, history, current);
        const text = result.map((message) => typeof message.content === "string" ? message.content : "").join("\n");

        expect(text).toContain("base instructions");
        expect(text).toContain("persistent system context");
        expect(text).toContain("recent question");
        expect(text).toContain("current request");
        expect(text).not.toContain("old turn");
        expect(text).toContain("1 组完整会话未在本轮发送");
    });

    test("fails when the required system and current messages alone exceed the budget", () => {
        const system: AiTextMessage = { role: "system", content: "instructions" };
        const current: AiTextMessage = { role: "user", content: "request ".repeat(50_000) };

        expect(() => budgetAgentHistory(system, [], current)).toThrow("暂时无法完整发送");
    });

    test("rejects an oversized live tool exchange without pruning it", () => {
        const messages = [{ role: "user", content: "tool output ".repeat(40_000) }] as ResponseInputMessage[];

        expect(() => assertAgentExchangeBudget(messages, [], "system")).toThrow("已完成的操作会保留");
    });

    test("excludes media data URLs from text accounting", () => {
        const messages = [{ role: "user", content: "data:image/png;base64," + "A".repeat(500_000) }] as ResponseInputMessage[];

        expect(() => assertAgentExchangeBudget(messages, [], "system")).not.toThrow();
    });
});
