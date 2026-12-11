import { describe, expect, test } from "bun:test";
import { AgentTurnFailedError, agentAssistantFailureText } from "../src/services/api/agent-assistant";

describe("助手已确认失败与断流未知结果分开", () => {
    test("空回复和输出截断使用简短明确的提示", () => {
        expect(agentAssistantFailureText("model_empty_response")).toBe("本次未返回内容");
        expect(agentAssistantFailureText("model_output_limit")).toBe("回复未完成");
    });
    test("单轮预算说明可以新发消息继续，而不是终身额度用尽", () => {
        for (const reason of ["turn_request_budget_exhausted", "turn_tool_step_budget_exhausted"]) {
            const text = agentAssistantFailureText(reason);
            expect(text).toContain("可以发新消息接着做");
            expect(text).toContain("已经完成的内容会保留");
        }
    });
    test("明确失败的回合使用独立错误类型并保留稳定原因", () => {
        const error = new AgentTurnFailedError("turn_request_budget_exhausted");
        expect(error).toBeInstanceOf(AgentTurnFailedError);
        expect(error.reason).toBe("turn_request_budget_exhausted");
        expect(error.message).toContain("步骤太多");
        expect(error.message).not.toContain("结果未知");
    });
    test("未知供应商细节不直接进入用户文案", () => {
        expect(agentAssistantFailureText("private-provider-error", "调用未完成")).toBe("调用未完成");
    });
});

test("宿主还没拿到业务能力清单时提示稍后再试，而不是落到通用兜底", () => {
    const text = agentAssistantFailureText("operations_unavailable", "调用未完成");
    expect(text).not.toBe("调用未完成");
    expect(text).toContain("稍后再试");
    // 与宿主不可达共用同一句话：对用户来说都是“还没准备好，等一下”。
    expect(text).toBe(agentAssistantFailureText("host_unreachable"));
});
