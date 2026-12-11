import { validateImageLayersDocument, type ImageLayersDocument } from "@/lib/image-layers/document";
import type { ImageLayersExport } from "@/lib/image-layers/encode";
import type { ImageLayersExportKind } from "@/lib/image-layers/export.worker";
import { assertUserScope, captureUserScope, type CapturedUserScope } from "@/lib/user-scope-guard";
import { subscribeUserScope } from "@/lib/user-scope";
import { uploadResourceFile, resourceFileUrl, type RemoteResource } from "@/services/api/resources";
import { downloadOwnedOrBrowserMedia } from "@/services/desktop-media-save";

let running = false;

type ExportOptions = { signal?: AbortSignal; expectedScope?: CapturedUserScope; onProgress?: (completed: number, total: number) => void };

export function exportImageLayers(document: ImageLayersDocument, options: ExportOptions = {}) {
    return runImageLayersWorker<ImageLayersExport>(document, options, "psd");
}

/** 只生成合成 PNG，供保存作品和下载合成图使用；PSD 留到用户导出时再编码。 */
export function exportImageLayersPreview(document: ImageLayersDocument, options: ExportOptions = {}) {
    return runImageLayersWorker<Blob>(document, options, "preview");
}

export function exportImageLayersArchive(document: ImageLayersDocument, options: ExportOptions = {}) {
    return runImageLayersWorker<Blob>(document, options, "archive");
}

async function runImageLayersWorker<T>(document: ImageLayersDocument, options: ExportOptions, kind: ImageLayersExportKind): Promise<T> {
    const expected = options.expectedScope ?? captureUserScope();
    assertUserScope(expected);
    options.signal?.throwIfAborted();
    validateImageLayersDocument(document);
    if (running) throw new Error("已有图层正在导出，请等待完成");
    running = true;
    try {
        return await new Promise<T>((resolve, reject) => {
            const worker = new Worker(new URL("../../lib/image-layers/export.worker.ts", import.meta.url), { type: "module" });
            let settled = false;
            let unsubscribe = () => {};
            const finish = (error?: unknown, result?: T) => {
                if (settled) return;
                settled = true;
                worker.terminate();
                clearTimeout(timeout);
                options.signal?.removeEventListener("abort", abort);
                unsubscribe();
                if (error) reject(error); else if (result) resolve(result);
            };
            const abort = () => finish(options.signal?.reason || new DOMException("导出已取消", "AbortError"));
            const timeout = setTimeout(() => finish(new Error("本地导出超时，请减少图层或图片尺寸后重试")), 120_000);
            unsubscribe = subscribeUserScope(() => finish(new Error("工作区已切换，本次导出已停止")));
            options.signal?.addEventListener("abort", abort, { once: true });
            worker.onerror = () => finish(new Error("本地导出 Worker 运行失败，请重试或更新应用"));
            worker.onmessageerror = () => finish(new Error("本地导出结果读取失败"));
            worker.onmessage = ({ data }) => {
                try {
                    assertUserScope(expected);
                    options.signal?.throwIfAborted();
                    if (data.type === "progress") options.onProgress?.(data.completed, data.total);
                    if (data.type === "result") finish(undefined, data.result);
                    if (data.type === "error") finish(new Error(data.error));
                } catch (error) { finish(error); }
            };
            try { worker.postMessage({ document, kind }); } catch (error) { finish(error); }
        });
    } finally { running = false; }
}

const artifactOperations = new WeakMap<Blob, { scope: string; key: string }>();

export async function saveImageLayersArtifact(blob: Blob, fileName: string, expectedScope: CapturedUserScope, signal?: AbortSignal): Promise<RemoteResource> {
    assertUserScope(expectedScope);
    signal?.throwIfAborted();
    if (!blob.size || !["image/vnd.adobe.photoshop", "application/zip"].includes(blob.type)) throw new Error("没有可保存的图层文件");
    const scope = `${expectedScope.userScope}:${expectedScope.epoch}`;
    let operation = artifactOperations.get(blob);
    if (!operation || operation.scope !== scope) {
        operation = { scope, key: `image-layers-export:${crypto.randomUUID()}` };
        artifactOperations.set(blob, operation);
    }
    const resource = await uploadResourceFile(blob, "file", { fileName, expectedScope, signal, idempotencyKey: operation.key });
    assertUserScope(expectedScope);
    signal?.throwIfAborted();
    return resource;
}

export async function downloadImageLayersArtifact(resource: RemoteResource, fileName: string, expectedScope: CapturedUserScope) {
    assertUserScope(expectedScope);
    return downloadOwnedOrBrowserMedia({ fileName, resourceId: resource.id, browserUrl: resourceFileUrl(resource.id) });
}
