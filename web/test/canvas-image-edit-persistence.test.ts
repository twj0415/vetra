import { expect, test } from "bun:test";
import {
    persistOwnedCanvasMediaNodes,
    type PersistOwnedCanvasMediaNodesDeps,
    type PersistOwnedCanvasMediaNodesStore,
} from "@/lib/canvas/canvas-media-persist";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

function imageNode(id: string, resource = id, assetId?: string): CanvasNodeData {
    return {
        id, type: CanvasNodeType.Image, title: id,
        position: { x: 0, y: 0 }, width: 10, height: 10,
        metadata: { storageKey: `resource:${resource}`, content: `/api/resources/${resource}/file`, assetId },
    };
}

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    return { promise, resolve };
}

function scenario() {
    const source = imageNode("source", "source", "asset-source");
    const result = imageNode("result");
    const edge: CanvasConnection = { id: "derived", fromNodeId: source.id, toNodeId: result.id };
    let nodes = [source, result];
    let connections = [edge];
    let snapshot: PersistOwnedCanvasMediaNodesStore | undefined;
    let setNodesCount = 0;
    const stored: PersistOwnedCanvasMediaNodesStore = { nodes: [...nodes], connections: [...connections] };
    const deps: PersistOwnedCanvasMediaNodesDeps = {
        ensureCanvasNodeAsset: async ({ node }) => ({ assetId: `asset-${node.id}`, confirmed: true, created: true, linkedToProject: true }),
        getStoredProject: () => stored,
        hasProject: () => true,
        updateProject: (_id, next) => { snapshot = next; },
        flushPersistence: async () => undefined,
        syncSnapshot: async () => undefined,
        readSavedProject: async () => snapshot,
        setNodes: (updater) => { setNodesCount += 1; nodes = updater(nodes); },
        getLiveProjectId: () => "canvas-a",
        getLiveNodes: () => nodes,
        getLiveConnections: () => connections,
        isLocalWorkspace: () => true,
    };
    return {
        source, result, edge, stored, deps,
        input: { canvasId: "canvas-a", mediaNodes: [result], mediaConnections: [edge], requireConfirmedAssets: true },
        get nodes() { return nodes; },
        set nodes(next: CanvasNodeData[]) { nodes = next; },
        get connections() { return connections; },
        set connections(next: CanvasConnection[]) { connections = next; },
        get snapshot() { return snapshot; },
        get setNodesCount() { return setNodesCount; },
    };
}

test("asset binding preserves live moves, renames and unrelated deletions", async () => {
    const state = scenario();
    const removed = imageNode("removed", "removed", "asset-removed");
    state.nodes = [...state.nodes, removed];
    state.stored.nodes.push(removed);
    state.stored.connections.push({ id: "stale-edge", fromNodeId: "source", toNodeId: "removed" });
    const entered = deferred();
    const gate = deferred();
    const ensure = state.deps.ensureCanvasNodeAsset;
    state.deps.ensureCanvasNodeAsset = async (input) => { entered.resolve(); await gate.promise; return ensure(input); };
    const pending = persistOwnedCanvasMediaNodes(state.input, state.deps);
    await entered.promise;
    state.nodes = [state.source, { ...state.result, title: "Renamed", position: { x: 125, y: 250 } }];
    gate.resolve();
    await pending;
    expect(state.snapshot?.nodes.map((node) => node.id)).toEqual(["source", "result"]);
    expect(state.snapshot?.nodes[1]).toMatchObject({ title: "Renamed", position: { x: 125, y: 250 }, metadata: { assetId: "asset-result" } });
    expect(state.snapshot?.connections).toEqual([state.edge]);
});

test("replacement while asset binding waits never receives the old asset", async () => {
    const state = scenario();
    const entered = deferred();
    const gate = deferred();
    state.deps.ensureCanvasNodeAsset = async () => { entered.resolve(); await gate.promise; return { assetId: "old-asset", confirmed: true, created: true, linkedToProject: true }; };
    const pending = persistOwnedCanvasMediaNodes(state.input, state.deps);
    const outcome = pending.then(() => undefined, (error: unknown) => error);
    await entered.promise;
    state.nodes = [state.source, imageNode("result", "replacement")];
    gate.resolve();
    expect(await outcome).toBeInstanceOf(Error);
    expect((await outcome as Error).message).toContain("图片已被替换");
    expect(state.snapshot).toBeUndefined();
    expect(state.setNodesCount).toBe(0);
    expect(state.nodes[1].metadata?.assetId).toBeUndefined();
});

test("asset binding failure prevents a successful snapshot acknowledgement", async () => {
    const state = scenario();
    state.deps.ensureCanvasNodeAsset = async () => { throw new Error("asset unavailable"); };
    await expect(persistOwnedCanvasMediaNodes(state.input, state.deps)).rejects.toThrow("asset unavailable");
    expect(state.snapshot).toBeUndefined();
});

test("readback verifies actual resource, asset identity and derived endpoints", async () => {
    for (const corruption of ["resource", "asset", "missing-edge", "wrong-edge"] as const) {
        const state = scenario();
        state.deps.readSavedProject = async () => {
            const saved = state.snapshot!;
            return {
                nodes: saved.nodes.map((node) => node.id !== "result" ? node : corruption === "resource"
                    ? imageNode("result", "wrong-resource", "asset-result")
                    : corruption === "asset" ? { ...node, metadata: { ...node.metadata, assetId: "wrong-asset" } } : node),
                connections: corruption === "missing-edge" ? [] : corruption === "wrong-edge" ? [{ ...state.edge, toNodeId: "source" }] : saved.connections,
            };
        };
        await expect(persistOwnedCanvasMediaNodes(state.input, state.deps)).rejects.toThrow("本地作品库回读");
    }
});

test("canonical resource identity accepts a refreshed display URL", async () => {
    const state = scenario();
    state.deps.readSavedProject = async () => ({
        nodes: state.snapshot!.nodes.map((node) => ({ ...node, metadata: { ...node.metadata, content: "blob:refreshed-preview" } })),
        connections: state.snapshot!.connections,
    });
    expect(await persistOwnedCanvasMediaNodes(state.input, state.deps)).toEqual(new Map([["result", "asset-result"]]));
});

test("opening the project cannot revert a concurrent move or rename", async () => {
    const state = scenario();
    let opened = false;
    state.deps.hasProject = () => opened;
    state.deps.openProject = async () => {
        state.nodes = state.nodes.map((node) => node.id === "result" ? { ...node, title: "After open", position: { x: 75, y: 80 } } : node);
        opened = true;
    };
    await persistOwnedCanvasMediaNodes(state.input, state.deps);
    expect(state.snapshot?.nodes[1]).toMatchObject({ title: "After open", position: { x: 75, y: 80 } });
});

test("a new unbound media node during project open requires another save", async () => {
    const state = scenario();
    let opened = false;
    state.deps.hasProject = () => opened;
    state.deps.openProject = async () => { state.nodes = [...state.nodes, imageNode("new-unbound")]; opened = true; };
    await expect(persistOwnedCanvasMediaNodes(state.input, state.deps)).rejects.toThrow("仍有未绑定素材");
    expect(state.snapshot).toBeUndefined();
});

test("a deleted derived edge is not restored by an older save request", async () => {
    const state = scenario();
    state.connections = [];
    await expect(persistOwnedCanvasMediaNodes(state.input, state.deps)).rejects.toThrow("连线已被删除");
    expect(state.snapshot).toBeUndefined();
    expect(state.connections).toEqual([]);
});
