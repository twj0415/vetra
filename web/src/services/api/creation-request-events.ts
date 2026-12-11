import { followBackendEvents } from "./backend-event-stream";
import type { CreationDraftDetail } from "./creation-chat";

export type CreationRequestState = "waiting" | "draft" | "submitted" | "cancelled";
export type CreationRequestEvent = { sequence: number; state: CreationRequestState; detail?: CreationDraftDetail };

/**
 * Follows one generation request until Go reports it submitted or cancelled.
 * Reconnects resume from the last sequence; the server ends the stream on a
 * terminal state, so a stream that closes without one reconnects.
 */
export function followCreationRequest(conversationId: string, requestId: string, onEvent: (event: CreationRequestEvent) => void, signal: AbortSignal) {
    const path = `/creation-conversations/${encodeURIComponent(conversationId)}/generation-requests/${encodeURIComponent(requestId)}/events`;
    let after = 0;
    return followBackendEvents(() => after ? `${path}?after=${after}` : path, (event) => {
        if (event.event !== "state" || !event.data || typeof event.data !== "object") return;
        const payload = event.data as CreationRequestEvent;
        if (!Number.isSafeInteger(payload.sequence) || payload.sequence <= after || event.id !== payload.sequence) return;
        if (!["waiting", "draft", "submitted", "cancelled"].includes(payload.state)) return;
        after = payload.sequence;
        onEvent(payload);
        if (payload.state === "submitted" || payload.state === "cancelled") return false;
    }, signal);
}
