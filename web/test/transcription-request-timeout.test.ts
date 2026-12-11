import { expect, test } from "bun:test";
import { AxiosError } from "axios";
import { apiClient, ApiError } from "@/services/api/request";
import { createTimelineTranscriptionTask } from "@/services/api/timeline-tasks";
import { captureUserScope } from "@/lib/user-scope-guard";
import { isUncertainLocalExecutorSubmit, localExecutorIntentAfterError, nextLocalExecutorClientOperationId } from "@/lib/plugins/builtin/editor/local-executor-session";



test("timeout is readable Chinese, never auto-retries and preserves uncertain submit identity", async () => {
    const previous = apiClient.defaults.adapter;
    let calls = 0;
    apiClient.defaults.adapter = async config => { calls++; throw new AxiosError("timeout of 35000ms exceeded", "ECONNABORTED", config); };
    try {
        let failure: unknown;
        try { await createTimelineTranscriptionTask({ resourceId: "resource", clientOperationId: "stable-operation" }); } catch (error) { failure = error; }
        expect(failure).toBeInstanceOf(ApiError);
        expect((failure as Error).message).toContain("任务可能已创建");
        expect(isUncertainLocalExecutorSubmit(failure)).toBe(true);
        const intent = localExecutorIntentAfterError({ clientOperationId: "stable-operation", frozenInputKey: "same-input" }, failure);
        expect(nextLocalExecutorClientOperationId(intent, "same-input")).toBe("stable-operation");
        expect(calls).toBe(1);
    } finally { apiClient.defaults.adapter = previous; }
});
