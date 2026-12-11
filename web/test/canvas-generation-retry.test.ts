import { expect, test, mock } from "bun:test";
import { retryStoredCanvasGeneration } from "../src/services/canvas-generation-retry";
import type { GenerationTask } from "../src/services/api/task-center";
import { getActiveUserScope, setActiveUserScope } from "../src/lib/user-scope";
import { UserScopeAbandonedError } from "../src/lib/user-scope-guard";

const noDeliveryRecovery = async (): Promise<GenerationTask> => { throw new Error("unexpected delivery recovery"); };

test("video retry reuses the persisted task without reading changed canvas inputs", async () => {
    const task = { id: "original", type: "canvas_video", status: "failed", errorCode: "request_not_sent", prompt: "original compiled prompt" } as GenerationTask;
    const queryGenerationTask = mock(async () => task);
    const retryGenerationTask = mock(async (_id: string, _options?: unknown) => ({ ...task, status: "queued" as const }));
    const waitForGenerationTask = mock(async () => ({ ...task, status: "succeeded" as const }));
    const result = await retryStoredCanvasGeneration(task.id, new AbortController().signal, () => {}, { queryGenerationTask, retryGenerationTask, waitForGenerationTask, recoverGenerationTaskDelivery: noDeliveryRecovery });
    expect(retryGenerationTask.mock.calls[0]?.[0]).toBe("original");
    expect(retryGenerationTask.mock.calls[0]?.[1]).toHaveProperty("expectedScope");
    expect(result.prompt).toBe(task.prompt);
    expect(waitForGenerationTask.mock.calls[0]?.[0]).toBe(task.id);
});

test("cancelled observation cannot start a paid retry", async () => {
    const controller = new AbortController();
    const task = { id: "original", type: "canvas_video", status: "failed" } as GenerationTask;
    const retryGenerationTask = mock(async () => task);
    await expect(retryStoredCanvasGeneration(task.id, controller.signal, () => {}, {
        queryGenerationTask: async () => { controller.abort(); return task; },
        retryGenerationTask,
        recoverGenerationTaskDelivery: noDeliveryRecovery,
        waitForGenerationTask: async () => task,
    })).rejects.toThrow();
    expect(retryGenerationTask).not.toHaveBeenCalled();
});

test("text, image and audio retries preserve task identity and stored inputs", async () => {
    for (const type of ["canvas_text", "canvas_image", "canvas_audio"]) {
        const task = { id: "original", type, status: "failed", errorCode: "request_not_sent", prompt: "frozen prompt", inputJson: '{"referenceImages":["original"]}' } as GenerationTask;
        const retry = mock(async () => ({ ...task, status: "queued" as const }));
        const result = await retryStoredCanvasGeneration(task.id, new AbortController().signal, () => {}, {
            queryGenerationTask: async () => task, retryGenerationTask: retry, waitForGenerationTask: async (_id, options) => options!.initialTask!, recoverGenerationTaskDelivery: noDeliveryRecovery,
        });
        expect(retry.mock.calls[0]?.[0]).toBe(task.id);
        expect(result.id).toBe(task.id);
        expect(result.prompt).toBe(task.prompt);
        expect(result.inputJson).toBe(task.inputJson);
    }
});

test("accepted or completed original videos are recovered instead of resubmitted", async () => {
    for (const status of ["running", "succeeded"] as const) {
        const task = { id: "original", type: "canvas_video", status } as GenerationTask;
        const retryGenerationTask = mock(async () => task);
        await retryStoredCanvasGeneration(task.id, new AbortController().signal, () => {}, {
            queryGenerationTask: async () => task, retryGenerationTask, waitForGenerationTask: async () => task, recoverGenerationTaskDelivery: noDeliveryRecovery,
        });
        expect(retryGenerationTask).not.toHaveBeenCalled();
    }
});

test("paused, timed out and retryable deliveries use recovery without a paid retry", async () => {
    for (const delivery of [{ stage: "delivery_paused" }, { stage: "delivery_timed_out" }, { resultState: "FAILED_RETRYABLE" as const }]) {
        const task = { id: "original", type: "canvas_video", status: "succeeded", ...delivery } as GenerationTask;
        const retryGenerationTask = mock(async () => task);
        const recoverGenerationTaskDelivery = mock(async (_id: string, _options?: unknown) => ({ ...task, stage: "downloading", resultState: "MATERIALIZING" as const }));
        const controller = new AbortController();
        const result = await retryStoredCanvasGeneration(task.id, controller.signal, () => {}, {
            queryGenerationTask: async () => task, retryGenerationTask, recoverGenerationTaskDelivery, waitForGenerationTask: async (_id, options) => options!.initialTask!,
        });
        expect(retryGenerationTask).not.toHaveBeenCalled();
        expect(recoverGenerationTaskDelivery).toHaveBeenCalledTimes(1);
        expect(recoverGenerationTaskDelivery.mock.calls[0]?.[0]).toBe(task.id);
        expect(recoverGenerationTaskDelivery.mock.calls[0]?.[1]).toMatchObject({ signal: controller.signal, expectedScope: { userScope: getActiveUserScope() } });
        expect(result.id).toBe(task.id);
        expect(result.status).toBe("succeeded");
    }
});

test("a lost retry response reads the original task without sending another retry", async () => {
    const original = { id: "original", type: "canvas_image", status: "failed", errorCode: "request_not_sent" } as GenerationTask;
    let task = original;
    const retryGenerationTask = mock(async () => { task = { ...original, status: "queued" }; throw new Error("response lost"); });
    const result = await retryStoredCanvasGeneration(task.id, new AbortController().signal, () => {}, {
        queryGenerationTask: async () => task, retryGenerationTask, waitForGenerationTask: async (_id, options) => options!.initialTask!, recoverGenerationTaskDelivery: noDeliveryRecovery,
    });
    expect(retryGenerationTask).toHaveBeenCalledTimes(1);
    expect(result.id).toBe(original.id);
    expect(result.status).toBe("queued");
});

test("a rejected retry keeps its failure without another submission", async () => {
    const task = { id: "original", type: "canvas_image", status: "failed", errorCode: "request_not_sent" } as GenerationTask;
    const retryGenerationTask = mock(async () => { throw new Error("retry rejected"); });
    await expect(retryStoredCanvasGeneration(task.id, new AbortController().signal, () => {}, {
        queryGenerationTask: async () => task, retryGenerationTask, waitForGenerationTask: async () => task, recoverGenerationTaskDelivery: noDeliveryRecovery,
    })).rejects.toThrow("retry rejected");
    expect(retryGenerationTask).toHaveBeenCalledTimes(1);
});

test("latest unsafe failures never send a paid retry and publish the authoritative task", async () => {
    for (const failure of [
        { errorCode: "network" }, { errorCode: "timeout" }, { errorCode: "moderation_input" }, { errorCode: "invalid_params" },
        { errorCode: "request_not_sent", stage: "submission_unknown" },
        { errorCode: "request_not_sent", state: "status_unavailable" },
        { errorCode: "request_not_sent", providerCancelStatus: "requested" },
        { errorCode: "request_not_sent", providerCancelStatus: "uncertain" },
        { errorCode: "throttled", outputs: [{ outputIndex: 0, mediaType: "image", resourceId: "saved" }] },
        {},
    ]) {
        const task = { id: "original", type: "canvas_image", status: "failed", ...failure } as GenerationTask;
        const retryGenerationTask = mock(async () => task);
        const publish = mock((_task: GenerationTask) => {});
        const waitForGenerationTask = mock(async () => task);
        await expect(retryStoredCanvasGeneration(task.id, new AbortController().signal, publish, {
            queryGenerationTask: async () => task, retryGenerationTask, waitForGenerationTask, recoverGenerationTaskDelivery: noDeliveryRecovery,
        })).rejects.toThrow();
        expect(retryGenerationTask).not.toHaveBeenCalled();
        expect(waitForGenerationTask).not.toHaveBeenCalled();
        expect(publish).toHaveBeenCalledWith(task);
    }
});

test("a lost delivery response only rereads the original task and cannot resubmit generation", async () => {
    const paused = { id: "original", type: "canvas_video", status: "succeeded", stage: "delivery_paused", resultState: "FAILED_RETRYABLE" } as GenerationTask;
    for (const resumed of [false, true]) {
        let task = paused;
        const retryGenerationTask = mock(async () => task);
        const recoverGenerationTaskDelivery = mock(async () => {
            if (resumed) task = { ...task, stage: "downloading", resultState: "MATERIALIZING" };
            throw new Error("delivery response lost");
        });
        const pending = retryStoredCanvasGeneration(task.id, new AbortController().signal, () => {}, {
            queryGenerationTask: async () => task, retryGenerationTask, recoverGenerationTaskDelivery, waitForGenerationTask: async (_id, options) => options!.initialTask!,
        });
        if (resumed) expect((await pending).resultState).toBe("MATERIALIZING");
        else await expect(pending).rejects.toThrow("delivery response lost");
        expect(retryGenerationTask).not.toHaveBeenCalled();
        expect(recoverGenerationTaskDelivery).toHaveBeenCalledTimes(1);
    }
});

test("A to B to A scope switch during the task read blocks retry and delivery recovery", async () => {
    const previousScope = getActiveUserScope();
    try {
        for (const status of ["failed", "succeeded"] as const) {
            setActiveUserScope("retry-owner");
            const task = { id: "original", type: "canvas_video", status, stage: "delivery_paused", errorCode: "request_not_sent" } as GenerationTask;
            const retryGenerationTask = mock(async () => task);
            const recoverGenerationTaskDelivery = mock(async () => task);
            const publish = mock(() => {});
            await expect(retryStoredCanvasGeneration(task.id, new AbortController().signal, publish, {
                queryGenerationTask: async () => { setActiveUserScope("other-owner"); setActiveUserScope("retry-owner"); return task; },
                retryGenerationTask, recoverGenerationTaskDelivery, waitForGenerationTask: async () => task,
            })).rejects.toBeInstanceOf(UserScopeAbandonedError);
            expect(retryGenerationTask).not.toHaveBeenCalled();
            expect(recoverGenerationTaskDelivery).not.toHaveBeenCalled();
            expect(publish).not.toHaveBeenCalled();
        }
    } finally { setActiveUserScope(previousScope); }
});
