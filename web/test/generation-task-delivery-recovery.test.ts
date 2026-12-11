import { expect, test } from "bun:test";
import { getActiveUserScope, setActiveUserScope } from "../src/lib/user-scope";
import { captureUserScope, UserScopeAbandonedError } from "../src/lib/user-scope-guard";
import { recoverGenerationTaskDelivery } from "../src/services/api/task-center";
import { apiClient } from "../src/services/api/request";

test("delivery recovery sends only the recovery endpoint with the captured scope and abort signal", async () => {
    const previousAdapter = apiClient.defaults.adapter;
    const expectedScope = captureUserScope();
    const controller = new AbortController();
    let requests = 0;
    apiClient.defaults.adapter = async config => {
        requests++;
        expect(config.method).toBe("post");
        expect(config.url).toBe("/tasks/original%2Ftask/recover-delivery");
        expect(config.signal).toBe(controller.signal);
        expect(config).toHaveProperty("expectedScope", expectedScope);
        expect(config.data).toBeUndefined();
        return { config, status: 200, statusText: "OK", headers: {}, data: { code: 0, msg: "", data: { id: "original/task", status: "succeeded", resultState: "MATERIALIZING" } } };
    };
    try {
        const task = await recoverGenerationTaskDelivery("original/task", { expectedScope, signal: controller.signal });
        expect(task.id).toBe("original/task");
        expect(task.resultState).toBe("MATERIALIZING");
        expect(requests).toBe(1);
    } finally { apiClient.defaults.adapter = previousAdapter; }
});

test("delivery recovery cannot publish a response after an A to B to A scope switch", async () => {
    const previousAdapter = apiClient.defaults.adapter;
    const previousScope = getActiveUserScope();
    setActiveUserScope("delivery-owner");
    const expectedScope = captureUserScope();
    let requests = 0;
    apiClient.defaults.adapter = async config => {
        requests++;
        setActiveUserScope("delivery-other");
        setActiveUserScope("delivery-owner");
        return { config, status: 200, statusText: "OK", headers: {}, data: { code: 0, msg: "", data: { id: "original", status: "succeeded" } } };
    };
    try {
        await expect(recoverGenerationTaskDelivery("original", { expectedScope })).rejects.toBeInstanceOf(UserScopeAbandonedError);
        expect(requests).toBe(1);
        await expect(recoverGenerationTaskDelivery("original", { expectedScope })).rejects.toBeInstanceOf(UserScopeAbandonedError);
        expect(requests).toBe(1);
    } finally {
        apiClient.defaults.adapter = previousAdapter;
        setActiveUserScope(previousScope);
    }
});

test("an aborted delivery recovery never sends a mutation", async () => {
    const previousAdapter = apiClient.defaults.adapter;
    let requests = 0;
    apiClient.defaults.adapter = async () => { requests++; throw new Error("unexpected request"); };
    const controller = new AbortController();
    controller.abort();
    try {
        await expect(recoverGenerationTaskDelivery("original", { signal: controller.signal })).rejects.toHaveProperty("name", "AbortError");
        expect(requests).toBe(0);
    } finally { apiClient.defaults.adapter = previousAdapter; }
});
