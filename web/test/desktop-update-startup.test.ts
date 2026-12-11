import { afterEach, beforeEach, expect, test } from "bun:test";
import { confirmDesktopUpdateStartup } from "@/services/desktop-update-startup";
import { desktopRuntimeSession } from "@/services/desktop/runtime-session";
import { useAssetStore } from "@/stores/use-asset-store";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { allocateDesktopTestEpochs } from "./fixtures/desktop-test-epoch";

const originalFetch = globalThis.fetch;
const assetOptions = useAssetStore.persist.getOptions();
const canvasOptions = useCanvasStore.persist.getOptions();
const originalWindow = globalThis.window;
let confirmed = 0;
let reads: string[] = [];
let failPath = "";

beforeEach(async () => {
    confirmed = 0;
    reads = [];
    failPath = "";
    Object.assign(globalThis, { window: {
        location: new URL("http://tauri.localhost/index.html"),
        __TAURI__: { core: { invoke: async (command: string, args: unknown) => {
            expect(command).toBe("desktop_update");
            expect(args).toEqual({ action: "confirm_startup" });
            confirmed++;
        } } },
    } });
    desktopRuntimeSession.install({
        epoch: allocateDesktopTestEpochs(),
        workspaceId: "fixture",
        baseURL: "http://127.0.0.1:43937/api",
        launchToken: "a".repeat(64),
        uiBootstrapToken: "b".repeat(64),
    });
    const storage = { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} };
    useAssetStore.persist.setOptions({ storage });
    useCanvasStore.persist.setOptions({ storage });
    await Promise.all([useAssetStore.persist.rehydrate(), useCanvasStore.persist.rehydrate()]);
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const path = new URL(input instanceof Request ? input.url : input).pathname.replace(/^\/api\//, "/");
        reads.push(path);
        if (path === failPath) throw new Error("synthetic backend read failure");
        const data = path === "/workspace/bootstrap" ? { profile: "local" } : path === "/assets" ? { assets: [] } : { projects: [] };
        return Response.json({ code: 0, data });
    }) as typeof fetch;
});

afterEach(() => {
    desktopRuntimeSession.invalidate();
    globalThis.fetch = originalFetch;
    useAssetStore.persist.setOptions(assetOptions);
    useCanvasStore.persist.setOptions(canvasOptions);
    Object.assign(globalThis, { window: originalWindow });
});

test("cleanup requires successful canonical reads even for an empty workspace", async () => {
    expect(await confirmDesktopUpdateStartup()).toBe(true);
    expect(reads.sort()).toEqual(["/assets", "/canvas-projects", "/workspace/bootstrap"]);
    expect(confirmed).toBe(1);
});

for (const store of [useAssetStore, useCanvasStore]) {
    test(`failed ${store === useAssetStore ? "asset" : "canvas"} cache hydration cannot discard recovery files`, async () => {
        store.persist.setOptions({ storage: { getItem: async () => { throw new Error("synthetic cache read failure"); }, setItem: async () => {}, removeItem: async () => {} } });
        await store.persist.rehydrate();
        expect(store.getState().hydrated).toBe(true);
        expect(store.persist.hasHydrated()).toBe(false);
        expect(await confirmDesktopUpdateStartup()).toBe(false);
        expect(confirmed).toBe(0);
        expect(reads).toEqual([]);
    });
}

for (const path of ["/assets", "/canvas-projects", "/workspace/bootstrap"]) {
    test(`a cached UI cannot confirm startup when ${path} fails`, async () => {
        failPath = path;
        await expect(confirmDesktopUpdateStartup()).rejects.toThrow("synthetic backend read failure");
        expect(confirmed).toBe(0);
    });
}

test.each(["http://localhost:3000/", "http://127.0.0.1:1420/"])("skips update cleanup at %s", async (url) => {
    Object.assign(window, { location: new URL(url) });
    expect(await confirmDesktopUpdateStartup()).toBe(false);
    expect(reads).toEqual([]);
    expect(confirmed).toBe(0);
});
