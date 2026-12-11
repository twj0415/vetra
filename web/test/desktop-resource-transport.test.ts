import { expect, test } from "bun:test";
import { captureBackendFetch, fetchBackendOrExternal } from "@/services/api/backend-fetch";
import { apiBaseURL, exposeDesktopApiBaseURL } from "@/services/api/request";
import { readOwnedResourceDownload } from "@/services/api/resources";
import { desktopNativeMediaSource } from "@/services/desktop/media-source";
import { desktopRuntimeSession } from "@/services/desktop/runtime-session";
import { allocateDesktopTestEpochs } from "./fixtures/desktop-test-epoch";

test("Tauri only sends its launch credential on the explicit backend transport", async () => {
    const originalFetch = globalThis.fetch;
    const oldBase = apiBaseURL;
    const oldWindow = globalThis.window;
    const fixtureToken = '1'.repeat(64);
    globalThis.window = { location: new URL('http://tauri.localhost/') } as unknown as Window & typeof globalThis;
    const base = "http://127.0.0.1:43944/api";
    const seen: Request[] = [];
    const spy = (async (input: RequestInfo | URL, init?: RequestInit) => {
        seen.push(new Request(input, init));
        return new Response();
    }) as typeof fetch;
    globalThis.fetch = spy;
    try {
        desktopRuntimeSession.install({ epoch: allocateDesktopTestEpochs(), workspaceId: "fixture", baseURL: base, launchToken: fixtureToken, uiBootstrapToken: "2".repeat(64) });
        exposeDesktopApiBaseURL(base);
        expect(globalThis.fetch).toBe(spy);
        await fetchBackendOrExternal("/api/resources/id/file");
        await fetchBackendOrExternal("https://external.invalid/api/resources/id/file");
        await fetch(`${base}/resources/id/file`);
        await expect(captureBackendFetch().fetch("/../other")).rejects.toThrow();
        expect(seen.map((request) => [request.url, request.headers.get("X-Desktop-Token"), request.redirect])).toEqual([
            [`${base}/resources/id/file`, fixtureToken, "error"],
            ["https://external.invalid/api/resources/id/file", null, "follow"],
            [`${base}/resources/id/file`, null, "follow"],
        ]);
    } finally {
        desktopRuntimeSession.invalidate();
        globalThis.window = oldWindow;
        exposeDesktopApiBaseURL(oldBase);
        globalThis.fetch = originalFetch;
    }
});

test("Tauri download caps the actual response and media addresses follow the active Go instance", async () => {
    const oldWindow = globalThis.window;
    const originalFetch = globalThis.fetch;
    const epoch = allocateDesktopTestEpochs();
    const start = { epoch, workspaceId: "fixture", baseURL: "http://127.0.0.1:43945/api", launchToken: "1".repeat(64), uiBootstrapToken: "2".repeat(64) };
    Object.defineProperty(globalThis, "window", { value: { location: new URL("http://tauri.localhost/") }, configurable: true, writable: true });
    try {
        desktopRuntimeSession.install(start);
        const requests: Request[] = [];
        let cancelled = 0;
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            requests.push(new Request(input, init));
            if (requests.length === 1) return new Response(new Uint8Array([4, 5, 6]));
            if (requests.length === 2) return new Response(new ReadableStream({
                start: (stream) => stream.enqueue(new Uint8Array([1, 2, 3, 4])),
                cancel: () => { cancelled++; },
            }));
            return new Response(null, { status: 403 });
        }) as typeof fetch;
        expect([...new Uint8Array(await (await readOwnedResourceDownload("owned", 3)).arrayBuffer())]).toEqual([4, 5, 6]);
        await expect(readOwnedResourceDownload("owned", 3)).rejects.toThrow("大小限制");
        await expect(readOwnedResourceDownload("foreign", 3)).rejects.toThrow("无法读取");
        expect(cancelled).toBe(1);
        expect(requests[0]?.url).toBe(`${start.baseURL}/resources/owned/file?proxy=1`);
        expect(requests.every((req) => req.headers.get("X-Desktop-Token") === start.launchToken && req.redirect === "error")).toBeTrue();
        expect(desktopNativeMediaSource("owned", true)).toBe(`${start.baseURL}/resources/owned/playback-stream?variant=playback`);
        expect(desktopNativeMediaSource("../foreign")).toBe("");
        desktopRuntimeSession.invalidate("recovering");
        expect(() => desktopNativeMediaSource("owned")).toThrow();
        const next = { ...start, epoch: epoch + 1, baseURL: "http://127.0.0.1:43946/api" };
        desktopRuntimeSession.install(next);
        expect(desktopNativeMediaSource("owned")).toBe(`${next.baseURL}/resources/owned/playback-stream`);
    } finally {
        desktopRuntimeSession.invalidate();
        globalThis.fetch = originalFetch;
        if (oldWindow === undefined) Reflect.deleteProperty(globalThis, "window");
        else globalThis.window = oldWindow;
    }
});
