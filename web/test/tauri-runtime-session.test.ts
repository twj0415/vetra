import { expect, test } from "bun:test";
import { captureBackendFetch } from "@/services/api/backend-fetch";
import { http } from "@/services/api/request";
import { DesktopRuntimeSession, desktopRuntimeSession, parseRuntimeBootstrap, resolveDesktopEndpoint } from "@/services/desktop/runtime-session";
import { waitForGenerationTask, type GenerationTask } from "@/services/api/task-center";
import { allocateDesktopTestEpochs } from "./fixtures/desktop-test-epoch";

const session = { epoch: 1, workspaceId: "fixture", baseURL: "http://127.0.0.1:43937/api", launchToken: "a".repeat(64), uiBootstrapToken: "b".repeat(64) };

test("only accepts canonical local bootstrap and paths under its API root", () => {
    for (const baseURL of ["http://127.0.0.1:65536/api", "http://127.0.0.1:80/api", "http://localhost:43937/api", `${session.baseURL}?token=1`]) {
        expect(() => parseRuntimeBootstrap({ ...session, baseURL })).toThrow();
    }
    for (const path of ["//other.test/path", "/../health", "/%2e%2e/health", "/%2fhealth", "/\\other.test/a", "/path#unexpected"]) {
        expect(() => resolveDesktopEndpoint(session, path)).toThrow();
    }
    expect(resolveDesktopEndpoint(session, "/tasks/id/text-events?after=7")).toBe(`${session.baseURL}/tasks/id/text-events?after=7`);
});

test("session replacement invalidates old captures, including a repeated epoch after failure", () => {
    const runtime = new DesktopRuntimeSession();
    const previous = runtime.install(session);
    const next = runtime.install({ ...session, epoch: 2 });
    expect(previous.signal.aborted).toBeTrue();
    expect(next.signal.aborted).toBeFalse();
    runtime.invalidate();
    expect(() => runtime.capture()).toThrow();
    expect(() => runtime.install({ ...session, epoch: 2 })).toThrow();
    expect(() => runtime.install({ ...session, epoch: 3, workspaceId: "other" })).toThrow();
});

test("waiting for replacement stops on cancellation and terminal host failure", async () => {
    const runtime = new DesktopRuntimeSession();
    runtime.install(session);
    runtime.invalidate("recovering");
    const caller = new AbortController();
    const waiting = runtime.waitUntilReady(caller.signal);
    caller.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
    const failed = runtime.waitUntilReady(new AbortController().signal);
    runtime.invalidate();
    await expect(failed).rejects.toThrow();
});

test("Tauri HTTP and stream use scoped credentials and discard a late response", async () => {
    const oldWindow = globalThis.window;
    const originalFetch = globalThis.fetch;
    Object.defineProperty(globalThis, "window", {
        value: { location: new URL("http://tauri.localhost/index.html") }, configurable: true, writable: true,
    });
    try {
        desktopRuntimeSession.install({ ...session, epoch: allocateDesktopTestEpochs() });
        const observed: Request[] = [];
        const credentials: RequestCredentials[] = [];
        let flush!: () => void;
        const held = new Promise<void>((resolve) => { flush = resolve; });
        let entered!: () => void;
        const requestStarted = new Promise<void>((resolve) => { entered = resolve; });
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = new Request(input, init);
            observed.push(request);
            if (init?.credentials) credentials.push(init.credentials);
            if (request.url.endsWith("/late")) { entered(); await held; }
            return Response.json({ code: 0, msg: "", data: { accepted: true } });
        }) as typeof fetch;
        expect(await http.post("/write", { value: 2 })).toEqual({ accepted: true });
        await captureBackendFetch().fetch("/tasks/id/text-events?after=7");
        await expect(http.get("//other.test/endpoint")).rejects.toThrow();
        expect(observed).toHaveLength(2);
        for (const request of observed) {
            expect(request.headers.get("X-Desktop-Token")).toBe(session.launchToken);
            expect(request.redirect).toBe("error");
        }
        expect(credentials).toEqual(["omit", "omit"]);
        const late = http.get("/late");
        await requestStarted;
        desktopRuntimeSession.invalidate();
        flush();
        await expect(late).rejects.toMatchObject({ name: "AbortError" });
        await expect(http.post("/write", {})).rejects.toMatchObject({ name: "AbortError" });
        expect(observed).toHaveLength(3);
    } finally {
        desktopRuntimeSession.invalidate();
        globalThis.fetch = originalFetch;
        if (oldWindow === undefined) Reflect.deleteProperty(globalThis, "window");
        else globalThis.window = oldWindow;
    }
});

test("text listener resumes by durable cursor without accepting buffered events from the old epoch", async () => {
    const oldWindow = globalThis.window;
    const originalFetch = globalThis.fetch;
    Object.defineProperty(globalThis, "window", {
        value: { location: new URL("http://tauri.localhost/index.html") }, configurable: true, writable: true,
    });
    const before = { ...session, epoch: allocateDesktopTestEpochs() };
    const after = { ...before, epoch: before.epoch + 1, baseURL: "http://127.0.0.1:43938/api", launchToken: "c".repeat(64) };
    const task = { id: "id", type: "canvas_text", status: "running", textDraft: "first" } as GenerationTask;
    const calls: { path: string; token: string | null; method: string }[] = [];
    const texts: string[] = [];
    const body = (text: string) => new TextEncoder().encode(text);
    let previousStream!: ReadableStreamDefaultController<Uint8Array>;
    try {
        desktopRuntimeSession.install(before);
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = new Request(input, init);
            const url = new URL(request.url);
            calls.push({ path: url.pathname + url.search, token: request.headers.get("X-Desktop-Token"), method: request.method });
            if (!url.pathname.endsWith("text-events")) return Response.json({ code: 0, data: { ...task, status: "succeeded" } });
            const headers = { "content-type": "text/event-stream" };
            if (url.port === "43937") return new Response(new ReadableStream({ start: (controller) => { previousStream = controller; } }), { headers });
            return new Response('id: 2\nevent: delta\ndata: {"content":"next"}\n\nid: 2\nevent: delta\ndata: {"content":"duplicate"}\n\nevent: terminal\ndata: {"finalText":"first+next"}\n\n', { headers });
        }) as typeof fetch;
        let firstSeen!: () => void;
        const firstUpdate = new Promise<void>((resolve) => { firstSeen = resolve; });
        const completed = waitForGenerationTask("id", { initialTask: task, timeoutMs: 4000, onTextDelta: (text) => { texts.push(text); firstSeen(); } });
        await Bun.sleep(0);
        previousStream.enqueue(body('id: 1\nevent: delta\ndata: {"content":"first+"}\n\n'));
        await firstUpdate;
        desktopRuntimeSession.invalidate("recovering");
        previousStream.enqueue(body('id: 99\nevent: delta\ndata: {"content":"stale"}\n\n'));
        desktopRuntimeSession.install(after);
        expect((await completed).status).toBe("succeeded");
        expect(texts).toEqual(["first+", "first+next"]);
        expect(calls).toEqual([
            { path: "/api/tasks/id/text-events", token: before.launchToken, method: "GET" },
            { path: "/api/tasks/id/text-events?after=1", token: after.launchToken, method: "GET" },
            { path: "/api/tasks/id", token: after.launchToken, method: "GET" },
        ]);
    } finally {
        desktopRuntimeSession.invalidate();
        globalThis.fetch = originalFetch;
        if (oldWindow === undefined) Reflect.deleteProperty(globalThis, "window");
        else globalThis.window = oldWindow;
    }
});
