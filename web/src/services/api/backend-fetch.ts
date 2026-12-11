import { apiBaseURL } from "./request";
import { desktopRequestHeaders, desktopRuntimeSession, resolveDesktopEndpoint } from "@/services/desktop/runtime-session";
import { isTauriWorkspaceDocument } from "@/services/desktop/tauri-runtime";

export function backendPathFromUrl(url: string) {
    const base = apiBaseURL.replace(/\/+$/u, "");
    if (url.startsWith(`${base}/`)) return url.slice(base.length);
    if (isTauriWorkspaceDocument() && url.startsWith("/api/")) return url.slice(4);
    return undefined;
}

export function fetchBackendOrExternal(url: string, init: RequestInit = {}) {
    const path = backendPathFromUrl(url);
    return path === undefined ? fetch(url, init) : captureBackendFetch(init.signal ?? undefined).fetch(path, init);
}

export function captureBackendFetch(callerSignal?: AbortSignal) {
    if (!isTauriWorkspaceDocument()) {
        const base = apiBaseURL.replace(/\/+$/u, "");
        return { signal: callerSignal, fetch: (path: string, init: RequestInit = {}) => fetch(`${base}${path}`, { ...init, signal: callerSignal ?? init.signal }) };
    }

    const session = desktopRuntimeSession.capture();
    const signal = callerSignal ? AbortSignal.any([session.signal, callerSignal]) : session.signal;
    return {
        signal,
        async fetch(path: string, init: RequestInit = {}) {
            signal.throwIfAborted();
            const response = await fetch(resolveDesktopEndpoint(session, path), {
                ...init,
                headers: desktopRequestHeaders(session, new Headers(init.headers)),
                signal,
                redirect: "error",
                credentials: "omit",
                cache: "no-store",
            });
            signal.throwIfAborted();
            return response;
        },
    };
}
