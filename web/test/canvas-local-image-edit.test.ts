import { afterEach, expect, test } from "bun:test";
import { getActiveUserScope, setActiveUserScope } from "@/lib/user-scope";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { CanvasImageEditExpiredError, CanvasImageEditSaveError, createLocalImageEditGuard, runLocalImageEdit, type LocalImageEditContext, type LocalImageEditResult } from "@/pages/canvas/canvas-local-image-edit";

const originalScope = getActiveUserScope();
afterEach(() => setActiveUserScope(originalScope));
const node = (id: string): CanvasNodeData => ({ id, type: CanvasNodeType.Image, title: id, position: { x: 0, y: 0 }, width: 100, height: 100, metadata: { storageKey: "resource:" + id, content: "/" + id } });
function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => { resolve = res; });
    return { promise, resolve };
}
function setup() {
    const source = node("source");
    const live: LocalImageEditContext = { canvasId: "canvas", nodes: [source], readOnly: false };
    const controller = new AbortController();
    const guard = createLocalImageEditGuard("canvas", source, controller.signal, () => live);
    let published = 0;
    const deps = {
        publish: (result: LocalImageEditResult) => { published++; live.nodes.push(...result.nodes); },
        getLiveNodes: () => live.nodes,
        persist: async (_result: LocalImageEditResult, options: typeof guard) => { options.assertCurrent(); },
    };
    return { source, live, controller, guard, deps, published: () => published };
}
const result = (): LocalImageEditResult => ({ nodes: [node("result")], connections: [{ id: "edge", fromNodeId: "source", toNodeId: "result" }] });

test("late processing cannot publish after canvas switch, source replacement, deletion, read-only or abort", async () => {
    const mutations = [
        (h: ReturnType<typeof setup>) => { h.live.canvasId = "other"; },
        (h: ReturnType<typeof setup>) => { h.source.metadata!.content = "/replaced"; },
        (h: ReturnType<typeof setup>) => { h.live.nodes = []; },
        (h: ReturnType<typeof setup>) => { h.live.readOnly = true; },
        (h: ReturnType<typeof setup>) => { h.controller.abort(); },
        (_h: ReturnType<typeof setup>) => { setActiveUserScope("other-owner"); setActiveUserScope(originalScope); },
    ];
    for (const mutate of mutations) {
        const h = setup();
        const processing = deferred<LocalImageEditResult>();
        const pending = runLocalImageEdit(h.guard, () => processing.promise, h.deps);
        mutate(h);
        processing.resolve(result());
        await expect(pending).rejects.toThrow();
        expect(h.published()).toBe(0);
    }
});

test("read-only is rejected before any image processing or upload", () => {
    const h = setup(); h.live.readOnly = true;
    expect(() => createLocalImageEditGuard("canvas", h.source, h.controller.signal, () => h.live)).toThrow(CanvasImageEditExpiredError);
});

test("processing or upload errors do not publish partial result nodes", async () => {
    const h = setup();
    await expect(runLocalImageEdit(h.guard, async () => { throw new Error("upload failed"); }, h.deps)).rejects.toThrow("upload failed");
    expect(h.published()).toBe(0);
});

test("failed save retains one result and retries only persistence, preserving later edits", async () => {
    const h = setup();
    let processed = 0, saved = 0;
    const writes: LocalImageEditResult[] = [];
    const persist = async (value: LocalImageEditResult) => {
        writes.push(value);
        if (++saved === 1) throw new Error("offline");
    };
    let failure!: CanvasImageEditSaveError;
    try {
        await runLocalImageEdit(h.guard, async () => { processed++; return result(); }, { ...h.deps, persist });
    } catch (error) {
        expect(error).toBeInstanceOf(CanvasImageEditSaveError);
        failure = error as CanvasImageEditSaveError;
    }
    expect(h.live.nodes.map((item) => item.id)).toEqual(["source", "result"]);
    h.live.nodes[1] = { ...h.live.nodes[1], title: "renamed", position: { x: 500, y: 600 } };
    await failure.retrySave();
    await failure.retrySave();
    expect(processed).toBe(1);
    expect(h.published()).toBe(1);
    expect(saved).toBe(2);
    expect(writes[1].nodes[0]).toMatchObject({ id: "result", title: "renamed", position: { x: 500, y: 600 } });
    expect(writes[0].connections).toEqual(writes[1].connections);
});

test("concurrent save retries share one write and cannot resurrect a deleted result", async () => {
    const h = setup();
    const gate = deferred<void>();
    let count = 0;
    let recovery!: CanvasImageEditSaveError;
    try {
        await runLocalImageEdit(h.guard, async () => result(), { ...h.deps, persist: async (_value, guard) => {
            if (++count === 1) throw new Error("offline");
            await gate.promise;
            guard.assertCurrent();
        } });
    } catch (error) { recovery = error as CanvasImageEditSaveError; }
    const first = recovery.retrySave(), second = recovery.retrySave();
    expect(first).toBe(second);
    h.live.nodes = [h.source];
    gate.resolve();
    await expect(first).rejects.toBeInstanceOf(CanvasImageEditExpiredError);
    expect(count).toBe(2);
    expect(h.published()).toBe(1);
});

test("source changes during persistence are checked inside the write chain", async () => {
    const h = setup();
    let writes = 0;
    await expect(runLocalImageEdit(h.guard, async () => result(), { ...h.deps, persist: async (_value, options) => {
        h.source.metadata!.storageKey = "resource:new-source";
        options.assertCurrent();
        writes++;
    } })).rejects.toBeInstanceOf(CanvasImageEditExpiredError);
    expect(writes).toBe(0);
});
