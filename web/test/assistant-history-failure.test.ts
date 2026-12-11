import { beforeEach, expect, mock, test } from "bun:test";

let failure = false;
let response: unknown;
mock.module("@/services/api/request", () => ({
    ApiError: class extends Error {},
    apiBaseURL: "/api",
    getTransportFailureKind: () => undefined,
    http: {
        get: async () => { if (failure) throw new Error("offline"); return response; },
        post: async (path: string) => {
            if (path === "/assistant/ui-session") return { token: "fixture-ui" };
            if (failure) throw new Error("offline");
            return response;
        },
    },
}));
const { createAssistantSession, activateAssistantSession, getAssistantHistory, listAssistantSessions, resetAgentUiSession } = await import("@/services/api/agent-assistant");
beforeEach(() => { failure = false; response = undefined; resetAgentUiSession(); });

test("C02: rejected create/activate cannot resolve as a new empty conversation", async () => {
    failure = true;
    await expect(createAssistantSession("a")).rejects.toThrow("offline");
    await expect(activateAssistantSession("a", "s2")).rejects.toThrow("offline");
});
test("C05: unavailable history/list are failures, not empty success", async () => {
    failure = true;
    await expect(getAssistantHistory("a")).rejects.toThrow("offline");
    await expect(listAssistantSessions("a")).rejects.toThrow("offline");
});
test("C02: malformed successful session response does not erase the current session", async () => {
    response = {};
    await expect(createAssistantSession("a")).rejects.toThrow();
    await expect(activateAssistantSession("a", "s2")).rejects.toThrow();
});
test("C05: malformed history is distinguished from genuine zero turns", async () => {
    response = {};
    await expect(getAssistantHistory("a")).rejects.toThrow();
    response = { sessionId: "s1", turns: [] };
    expect(await getAssistantHistory("a")).toEqual(response);
});

test("history retains the classified failure summary instead of replacing it with generic copy", async () => {
    const failureSummary = { reason: "模型服务暂时不可用", action: "请稍后重试" };
    response = { sessionId: "s1", turns: [{ turnId: "t1", error: "upstream failed", errorReason: "model_error", failureSummary }] };
    const history = await getAssistantHistory({ kind: "creation", id: "c1" });
    expect(history.turns[0].failureSummary).toEqual(failureSummary);
    expect(history.turns[0].error).not.toContain("upstream failed");
});
