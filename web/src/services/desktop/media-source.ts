import { desktopRuntimeSession, resolveDesktopEndpoint } from "./runtime-session";
import { isTauriWorkspaceDocument } from "./tauri-runtime";
import { captureBackendFetch } from "@/services/api/backend-fetch";

// Only pass this URL to a native media element. Byte consumers use the resource API.
export function desktopNativeMediaSource(id: string, compatible = false) {
    if (!isTauriWorkspaceDocument() || !/^[a-zA-Z0-9_-]{1,128}$/u.test(id)) return "";
    const session = desktopRuntimeSession.capture();
    return resolveDesktopEndpoint(session, playbackPath(id, compatible));
}

function playbackPath(id: string, compatible: boolean) {
    return `/resources/${encodeURIComponent(id)}/playback-stream${compatible ? "?variant=playback" : ""}`;
}

export async function hasDesktopPlaybackCopy(id: string, signal: AbortSignal) {
    const response = await captureBackendFetch(signal).fetch(playbackPath(id, true), { method: "HEAD" });
    if (!response.ok) throw new Error("视频预览不可用，请重试");
    return response.headers.get("ETag")?.endsWith(':pb"') ?? false;
}
