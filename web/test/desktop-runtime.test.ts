import { expect, test } from "bun:test";
import { isNativeDesktopRuntime } from "@/lib/runtime-mode";
import { getActiveUserScope, setActiveUserScope } from "@/lib/user-scope";
import { bootstrapDesktopRuntime } from "@/services/desktop-runtime";
import { desktopRuntimeSession } from "@/services/desktop/runtime-session";
import { allocateDesktopTestEpochs } from "./fixtures/desktop-test-epoch";

test.each([
    ["http://tauri.localhost/", true],
    ["http://tauri.localhost/index.html", true],
    ["http://tauri.localhost/preview", false],
    ["http://tauri.localhost/?preview=1", false],
    ["https://example.test/", false],
    ["custom://example.test/", false],
    ["http://localhost:5173/", false],
] as const)("checks native desktop detection for %s", (url, expected) => {
    const oldWindow = globalThis.window;
    Object.assign(globalThis, { window: { location: new URL(url) } });
    try {
        expect(isNativeDesktopRuntime()).toBe(expected);
    } finally {
        globalThis.window = oldWindow;
    }
});

test.each([
    ["normal startup", false],
    ["explicit recovery", true],
] as const)("old snapshot lookup during %s", async (_mode, restoreWorkspaceTransfer) => {
    const oldWindow = globalThis.window;
    const oldFetch = globalThis.fetch;
    const oldScope = getActiveUserScope();
    const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const requested: string[] = [];
    let finishMonitor!: () => void;
    const monitorFinished = new Promise<void>((resolve) => { finishMonitor = resolve; });
    Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: restoreWorkspaceTransfer ? { locks: { request: (_name: string, _options: unknown, load: () => Promise<void>) => load() } } : {},
    });
    Object.assign(globalThis, { window: {
        location: new URL("http://tauri.localhost/index.html"),
        __TAURI__: { core: { invoke: async (command: string) => {
            if (command === "runtime_bootstrap") {
                return {
                    epoch: allocateDesktopTestEpochs(),
                    workspaceId: "fixture",
                    baseURL: "http://127.0.0.1:43937/api",
                    launchToken: "a".repeat(64),
                    uiBootstrapToken: "b".repeat(64),
                    restoreWorkspaceTransfer,
                };
            }
            expect(command).toBe("runtime_status");
            finishMonitor();
            return { state: "stopped", epoch: null };
        } } },
    } });
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        requested.push(new URL(input instanceof Request ? input.url : input).pathname);
        return Response.json({ code: 0, data: null, msg: "" });
    }) as typeof fetch;
    try {
        const started = await bootstrapDesktopRuntime();
        await monitorFinished;
        expect(started).toBe(true);
        expect(requested).toEqual(restoreWorkspaceTransfer ? ["/api/desktop/browser-snapshot"] : []);
        expect(getActiveUserScope()).toBe("fixture");
    } finally {
        desktopRuntimeSession.invalidate();
        globalThis.fetch = oldFetch;
        globalThis.window = oldWindow;
        setActiveUserScope(oldScope);
        if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
        else Reflect.deleteProperty(globalThis, "navigator");
    }
});
