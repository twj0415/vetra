import { expect, test } from "bun:test";
import { streamAgentChat, ensureAgentUiSession, resetAgentUiSession, AgentObserverInterruptedError } from "@/services/api/agent-assistant";
import { subscribeCanvasProjectUpdates } from "@/services/api/canvas-project-events";
import { followCreationRequest } from "@/services/api/creation-request-events";
import { desktopRuntimeSession } from "@/services/desktop/runtime-session";
import { allocateDesktopTestEpochs } from "./fixtures/desktop-test-epoch";

function notification() {
    let notify!: () => void;
    const notified = new Promise<void>(resolve => { notify = resolve; });
    return { notify, notified };
}

const baseURL = (epoch: number) => `http://127.0.0.1:${43200 + epoch}/api`;
const token = (epoch: number) => epoch.toString(16).padStart(64, "0");

function mount(epoch: number, fetch: typeof globalThis.fetch) {
    const oldWindow = globalThis.window, originalFetch = globalThis.fetch;
    const firstEpochOffset = allocateDesktopTestEpochs() - epoch;
    Object.defineProperty(globalThis, "window", { value: { location: new URL("http://tauri.localhost/") }, configurable: true, writable: true });
    function install(epoch: number) {
        desktopRuntimeSession.install({ epoch: epoch + firstEpochOffset, baseURL: baseURL(epoch), workspaceId: "fixture", launchToken: token(epoch), uiBootstrapToken: "b".repeat(64) });
    }
    globalThis.fetch = fetch;
    install(epoch);
    return {
        install,
        cleanup() {
            desktopRuntimeSession.invalidate();
            resetAgentUiSession();
            globalThis.fetch = originalFetch;
            if (oldWindow === undefined) Reflect.deleteProperty(globalThis, "window");
            else globalThis.window = oldWindow;
        },
    };
}

test("only canvas updates refresh the page, and approvals resume by cursor after replacement", async () => {
    const requests: Request[] = [];
    const writer = new Map<string, ReadableStreamDefaultController<Uint8Array>>();
    const push = (key: string, text: string) => writer.get(key)!.enqueue(new TextEncoder().encode(text));
    const firstUpdate = notification(), approval = notification(), canvasReconnected = notification();
    const approvalLifetime = new AbortController();
    const fixture = mount(11, (async (input, init) => {
        const request = new Request(input, init);
        requests.push(request);
        const url = new URL(request.url);
        const canvas = url.pathname.includes("canvas-projects");
        const first = url.port === "43211";
        return new Response(new ReadableStream<Uint8Array>({ start(controller) {
            const key = (canvas ? "canvas" : "approval") + (first ? "-old" : "-new");
            writer.set(key, controller);
            if (canvas) push(key, `event: ready\ndata: {"revision":${first ? 3 : 5}}\n\nevent: canvas.updated\ndata: {"revision":${first ? 4 : 6}}\n\n`);
            else if (first) push(key, 'id: 1\nevent: state\ndata: {"sequence":1,"state":"waiting"}\n\n');
            else push(key, 'id: 1\nevent: state\ndata: {"sequence":1,"state":"waiting"}\n\nid: 3\nevent: state\ndata: {"sequence":3,"state":"submitted"}\n\n');
        } }), { headers: { "Content-Type": "text/event-stream" } });
    }) as typeof fetch);
    const states: string[] = [];
    let firstUpdates = 0, reconnectedUpdates = 0, reconnecting = false;
    const unsubscribe = subscribeCanvasProjectUpdates("canvas", () => {
        if (reconnecting) {
            reconnectedUpdates++;
            canvasReconnected.notify();
        } else {
            firstUpdates++;
            firstUpdate.notify();
        }
    });
    try {
        const approvals = followCreationRequest("conversation", "request", event => {
            states.push(event.state);
            approval.notify();
        }, approvalLifetime.signal);
        await Promise.all([firstUpdate.notified, approval.notified]);
        expect(firstUpdates).toBe(1);
        push("canvas-old", 'event: canvas.updated\ndata: {"revision":99}\n\n');
        push("approval-old", 'id: 8\nevent: state\ndata: {"sequence":8,"state":"cancelled"}\n\n');
        desktopRuntimeSession.invalidate("recovering");
        reconnecting = true;
        fixture.install(12);
        await Promise.all([canvasReconnected.notified, approvals]);
        expect(reconnectedUpdates).toBe(1);
        expect(states).toEqual(["waiting", "submitted"]);
        expect(requests.filter(request => request.url.includes("43212")).map(request => new URL(request.url).search).sort()).toEqual(["", "?after=1"]);
        expect(requests.every(request => request.method === "GET" && request.headers.get("X-Desktop-Token") === token(request.url.includes("43212") ? 12 : 11))).toBeTrue();
    } finally {
        unsubscribe?.();
        approvalLifetime.abort();
        fixture.cleanup();
    }
});

test("desktop assistant rotates its UI session and does not replay the interrupted chat write", async () => {
    let chat!: ReadableStreamDefaultController<Uint8Array>;
    const requests: Request[] = [];
    const firstDelta = notification();
    const fixture = mount(13, (async (input, init) => {
        const request = new Request(input, init);
        requests.push(request);
        const url = new URL(request.url);
        if (url.pathname.endsWith("/ui-session")) {
            return Response.json({ code: 0, data: { token: `ui-${url.port}`, expiresAt: new Date(Date.now() + 120_000).toISOString() } });
        }
        const body = new ReadableStream<Uint8Array>({ start(controller) {
            chat = controller;
            controller.enqueue(new TextEncoder().encode('{"type":"text_delta","delta":"visible"}\n'));
        } });
        return new Response(body, { headers: { "Content-Type": "application/x-ndjson", "X-vetra-Turn-Admission": "admitted", "X-vetra-Turn-Id": "turn" } });
    }) as typeof fetch);
    try {
        let admitted: string | undefined, settled = false;
        const deltas: string[] = [];
        const pending = streamAgentChat("canvas", "fixture", {
            onAdmitted: id => { admitted = id; },
            onDelta: text => { deltas.push(text); firstDelta.notify(); },
            onTurnEnd: () => { settled = true; },
        });
        await firstDelta.notified;
        desktopRuntimeSession.invalidate("recovering");
        fixture.install(14);
        chat.enqueue(new TextEncoder().encode('{"type":"text_delta","delta":"stale"}\n{"type":"turn_end"}\n'));
        await expect(pending).rejects.toBeInstanceOf(AgentObserverInterruptedError);
        expect(await ensureAgentUiSession()).toBe("ui-43214");
        expect(admitted).toBe("turn");
        expect(deltas).toEqual(["visible"]);
        expect(settled).toBeFalse();
        expect(requests.map(request => [request.url, request.headers.get("X-vetra-Ui-Session")])).toEqual([
            [`${baseURL(13)}/assistant/ui-session`, null],
            [`${baseURL(13)}/assistant/chat`, "ui-43213"],
            [`${baseURL(14)}/assistant/ui-session`, null],
        ]);
    } finally {
        fixture.cleanup();
    }
});
