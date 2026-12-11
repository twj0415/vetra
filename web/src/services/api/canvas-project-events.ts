import { isTauriWorkspaceDocument } from "@/services/desktop/tauri-runtime";
import { followBackendEvents } from "./backend-event-stream";

export function subscribeCanvasProjectUpdates(id: string, onUpdate: () => void) {
    const path = `/canvas-projects/${encodeURIComponent(id)}/events`;
    if (isTauriWorkspaceDocument()) {
        const lifetime = new AbortController();
        void followBackendEvents(() => path, (event) => {
            if (event.event === "canvas.updated") onUpdate();
        }, lifetime.signal);
        return () => lifetime.abort();
    }
    if (window.location.protocol !== "http:") return;
    const source = new EventSource(`/api${path}`);
    source.addEventListener("canvas.updated", onUpdate);
    return () => {
        source.removeEventListener("canvas.updated", onUpdate);
        source.close();
    };
}
