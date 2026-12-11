import { expect, test } from "bun:test";
import { restorablePendingGeneration } from "../src/pages/create/use-creation-input";
import type { PendingCreationGeneration } from "../src/services/assistant-attachments";

const pending: PendingCreationGeneration = {
    requestId: "request", conversationId: "chat", text: "一只猫", attachments: [], skills: [], kind: "image", phase: "preparing",
    createdAt: "2026-11-05T00:00:00.000Z", preferences: { requestId: "request", model: "studio::image", count: 1, options: {} },
};

test("a cached request from the removed direct-submit flow is dropped, not re-prepared", () => {
    expect(restorablePendingGeneration({ ...pending, preflight: false } as PendingCreationGeneration)).toBeUndefined();
});

test("a cached preparation request is restored without the retired flag", () => {
    expect(restorablePendingGeneration({ ...pending, preflight: true } as PendingCreationGeneration)).toEqual(pending);
    expect(restorablePendingGeneration(pending)).toEqual(pending);
    expect(restorablePendingGeneration(undefined)).toBeUndefined();
});
