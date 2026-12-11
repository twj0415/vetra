import { saveAs } from "file-saver";
import { nanoid } from "nanoid";

import { sanitizeDownloadFileName } from "@/lib/canvas/canvas-media-download";
import { assertUserScope, type CapturedUserScope } from "@/lib/user-scope-guard";
import { ownedResourceIdFromMediaRef, uploadResourceFile } from "@/services/api/resources";
import { ApiError, http } from "@/services/api/request";
import { desktopRuntimeSession } from "@/services/desktop/runtime-session";
import { isTauriWorkspaceDocument, revealTauriOwnedMedia, saveTauriOwnedMedia, saveTauriOwnedMediaBatch, saveTauriStagedArtifact } from "@/services/desktop/tauri-runtime";

export type OwnedMediaSaveResult = "saved" | "saved-to-disk" | "cancelled";

export async function revealOwnedMedia(resourceId: string) {
    if (!resourceId.trim()) throw new Error("作品尚未保存到本地");
    if (isTauriWorkspaceDocument()) return revealTauriOwnedMedia(resourceId);
    throw new Error("当前应用不支持在文件夹中显示作品，请更新桌面版");
}

export function supportsNativeOwnedMediaSave() {
    return isTauriWorkspaceDocument();
}

export async function downloadOwnedOrBrowserMedia(options: { fileName: string; resourceId?: string; browserUrl?: string }): Promise<OwnedMediaSaveResult> {
    const fileName = sanitizeDownloadFileName(options.fileName);
    const browserUrl = options.browserUrl?.trim();
    const ownedId = options.resourceId?.trim() || ownedResourceIdFromMediaRef(undefined, browserUrl);
    if (isTauriWorkspaceDocument()) {
        if (!ownedId) throw new Error("没有可导出的本机文件");
        return saveTauriOwnedMedia(ownedId, fileName);
    }
    if (!browserUrl) throw new Error("没有可导出的文件");
    saveAs(browserUrl, fileName);
    return "saved";
}

export type OwnedMediaBatchItem = { fileName: string; resourceId?: string; browserUrl?: string };
export type OwnedMediaBatchResult = { status: "saved" | "cancelled"; saved: number; failed: string[]; skipped: number };

/** 浏览器连续触发下载时需要间隔，否则后面的下载会被合并或丢弃。 */
const BROWSER_BATCH_DOWNLOAD_INTERVAL_MS = 300;

/**
 * 批量导出：桌面版只弹一次文件夹选择，由本机后端逐个复制；浏览器里逐个交给下载。
 * 桌面版没有本机资源的条目（如外链）计入 skipped，不会走浏览器下载绕过所有权检查。
 */
export async function downloadOwnedOrBrowserMediaBatch(items: OwnedMediaBatchItem[]): Promise<OwnedMediaBatchResult> {
    const named = items.map((item) => ({ ...item, fileName: sanitizeDownloadFileName(item.fileName) }));
    if (isTauriWorkspaceDocument()) {
        const owned = named.filter((item) => item.resourceId?.trim());
        if (!owned.length) throw new Error("所选内容里没有已保存到本机的文件");
        const skipped = named.length - owned.length;
        const receipt = await saveTauriOwnedMediaBatch(owned.map((item) => ({ fileName: item.fileName, resourceId: item.resourceId!.trim() })));
        if (!receipt) return { status: "cancelled", saved: 0, failed: [], skipped };
        if (receipt.includes("cancelled")) throw new Error("应用已关闭，导出没有完成");
        return {
            status: "saved", saved: receipt.filter((item) => item === "saved").length, skipped,
            failed: owned.filter((_, i) => receipt[i] !== "saved").map((item) => item.fileName),
        };
    }
    let saved = 0;
    let skipped = 0;
    for (const item of named) {
        const url = item.browserUrl?.trim();
        if (!url) {
            skipped += 1;
            continue;
        }
        if (saved > 0) await new Promise((resolve) => window.setTimeout(resolve, BROWSER_BATCH_DOWNLOAD_INTERVAL_MS));
        saveAs(url, item.fileName);
        saved += 1;
    }
    return { status: "saved", saved, failed: [], skipped };
}

export async function saveOwnedOrBrowserBlob(fileName: string, blob: Blob): Promise<OwnedMediaSaveResult> {
    const name = sanitizeDownloadFileName(fileName, "未命名导出");
    if (isTauriWorkspaceDocument()) return stageAndSaveArtifact(name, blob);
    saveAs(blob, name);
    return "saved";
}

async function stageAndSaveArtifact(name: string, blob: Blob): Promise<OwnedMediaSaveResult> {
    if (blob.size > 1024 ** 3) throw new Error("导出文件不能超过 1 GiB");
    const { signal, epoch } = desktopRuntimeSession.capture();
    const path = "/desktop/export-artifacts";
    let staged: { artifactId: string };
    try {
        staged = await http.post(path, blob, { headers: { "Content-Type": "application/octet-stream" }, signal, timeout: 190_000 });
    } catch (error) {
        if (error instanceof ApiError && error.reason === "disk_full") throw new Error("系统临时目录空间不足");
        if (error instanceof ApiError && error.reason === "export_staging_busy") throw new Error("另一个导出正在暂存，请稍后重试");
        throw error;
    }
    if (!/^[0-9a-f]{32}$/.test(staged.artifactId)) throw new Error("无法取得导出文件凭据");
    try {
        signal.throwIfAborted();
        return await saveTauriStagedArtifact(staged.artifactId, name, epoch);
    } finally {
        if (!signal.aborted) {
            // Expiry is the fallback when the sidecar is unreachable during cleanup.
            void http.delete(path, { headers: { "X-Vetra-Export-Artifact": staged.artifactId }, signal }).catch(() => undefined);
        }
    }
}

/** Desktop timeline exports keep their owned resource and existing completion result. */
export async function saveOwnedOrBrowserVideoBlob(fileName: string, blob: Blob, expectedScope: CapturedUserScope): Promise<OwnedMediaSaveResult> {
    assertUserScope(expectedScope);
    if (!supportsNativeOwnedMediaSave()) return saveOwnedOrBrowserBlob(fileName, blob);
    const name = sanitizeDownloadFileName(fileName, "未命名导出.mp4");
    const resource = await uploadResourceFile(blob, "video", {
        fileName: name,
        expectedScope,
        idempotencyKey: `video-export:${nanoid()}`,
    });
    assertUserScope(expectedScope);
    const result = await downloadOwnedOrBrowserMedia({ fileName: name, resourceId: resource.id });
    return result === "saved-to-disk" ? "saved" : result;
}

export function reportOwnedMediaSave(message: { success: (text: string) => void; error: (text: string) => void }, result: Promise<OwnedMediaSaveResult>) {
    return result
        .then((status) => {
            if (status === "saved-to-disk") message.success("已保存到所选位置");
        })
        .catch((error) => {
            message.error(error instanceof Error && error.message.trim() ? error.message : "保存没有完成，请再试一次");
        });
}
