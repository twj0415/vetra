import { getAgentHostStatus, type AgentHostStatus } from "@/services/api/agent-assistant";
import { assistantStatusNotice } from "@/lib/assistant-status";
import { ApiError, getTransportFailureKind } from "@/services/api/request";

class AssistantNotReadyError extends Error {
    constructor(readonly reason?: string) { super(assistantStatusNotice(reason).text); }
}

export function isAssistantConnectionFailure(error: unknown): boolean {
    return error instanceof AssistantNotReadyError
        ? ["host_starting", "host_unreachable", "host_start_failed"].includes(error.reason || "")
        : error instanceof ApiError && (error.retryable || Boolean(getTransportFailureKind(error)));
}

/** Only wait before dispatch. Never replay a chat whose outcome might already include writes. */
export async function waitForAssistant(signal: AbortSignal, readStatus = getAgentHostStatus, attempts = 20): Promise<AgentHostStatus> {
    for (let attempt = 0; attempt < attempts; attempt++) {
        signal.throwIfAborted();
        try {
            const status = await readStatus(signal);
            signal.throwIfAborted();
            if (status.available) return status;
            throw new AssistantNotReadyError(status.reason);
        } catch (error) {
            signal.throwIfAborted();
            if (!isAssistantConnectionFailure(error)) throw error;
        }
        if (attempt + 1 === attempts) break;
        await new Promise<void>((resolve, reject) => {
            const abort = () => { clearTimeout(timer); reject(new DOMException("Stopped", "AbortError")); };
            const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, 500);
            signal.addEventListener("abort", abort, { once: true });
        });
    }
    throw new AssistantNotReadyError("host_unreachable");
}
