import { desktopRuntimeSession } from "@/services/desktop/runtime-session";
import { isTauriWorkspaceDocument } from "@/services/desktop/tauri-runtime";
import { captureBackendFetch } from "./backend-fetch";
import { consumeTaskTextStream, createTaskTextStreamParser, type TaskTextStreamEvent } from "./task-text-stream";

function waitToReconnect(ms: number, signal: AbortSignal) {
    if (signal.aborted) return Promise.resolve();
    return new Promise<void>((resolve) => {
        const finish = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", finish);
            resolve();
        };
        const timer = setTimeout(finish, ms);
        signal.addEventListener("abort", finish, { once: true });
    });
}

/** Reconnect only a read subscription. The caller owns cursor and terminal semantics. */
export async function followBackendEvents(path: () => string, onEvent: (event: TaskTextStreamEvent, signal: AbortSignal) => boolean | void, signal: AbortSignal) {
    const desktop = isTauriWorkspaceDocument();
    let retryMs = 1000;
    while (!signal.aborted) {
        if (desktop) {
            try { await desktopRuntimeSession.waitUntilReady(signal); } catch { return; }
        }
        if (signal.aborted) return;
        let connection: AbortSignal | undefined;
        try {
            const stream = captureBackendFetch(signal);
            const current = stream.signal ?? signal;
            connection = current;
            const response = await stream.fetch(path(), { headers: { Accept: "text/event-stream" }, credentials: "include" });
            current.throwIfAborted();
            const { status } = response;
            if (status >= 400 && status < 500 && status !== 408 && status !== 429) return;
            if (!response.ok || !response.body || !response.headers.get("content-type")?.toLowerCase().includes("text/event-stream")) throw new Error("事件流不可用");
            const reader = response.body.getReader(), decoder = new TextDecoder(), parser = createTaskTextStreamParser();
            const cancel = () => { void reader.cancel().catch(() => undefined); };
            current.addEventListener("abort", cancel, { once: true });
            let stop = false;
            try {
                while (!stop) {
                    const { value, done } = await reader.read();
                    current.throwIfAborted();
                    if (done) break;
                    consumeTaskTextStream(parser, decoder.decode(value, { stream: true }), (event) => {
                        current.throwIfAborted();
                        retryMs = 1000;
                        if (!stop) stop = onEvent(event, current) === false;
                    });
                }
            } finally {
                current.removeEventListener("abort", cancel);
                cancel();
                reader.releaseLock();
            }
            if (stop) return;
        } catch {
            if (signal.aborted) return;
            if (desktop && connection?.aborted) continue;
        }
        await waitToReconnect(retryMs, signal);
        retryMs = Math.min(retryMs * 2, 15_000);
    }
}
