import { fetchBackendOrExternal } from "@/services/api/backend-fetch";
const RASTER_TIMEOUT_MS = 15_000;

export type PreparedRasterSource = {
    url: string;
    release: () => void;
};

type BlobReader = () => Promise<Blob | null>;

/**
 * 把原图整理成可解码的本地地址。读取和解码都有超时与取消；
 * 资源读取失败时直接报错，不拿显示用 URL 顶替。
 */
export async function prepareRasterSource(source: string, readBlob?: BlobReader, signal?: AbortSignal): Promise<PreparedRasterSource> {
    signal?.throwIfAborted();
    if (!readBlob && source.trim() === "") throw new Error("图片地址为空");
    if (/^(?:data|blob):/.test(source)) return { url: source, release: noop };

    const blob = await runBounded(signal, "原图读取超时", (bounded) => readOriginal(source, readBlob, bounded));
    if (blob.size === 0) throw new Error("原图文件为空");
    const objectUrl = URL.createObjectURL(blob);
    return { url: objectUrl, release: () => URL.revokeObjectURL(objectUrl) };
}

export function loadRasterImage(source: string, signal?: AbortSignal): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const image = new Image();
        let pending = true;
        const done = (failure?: Error) => {
            if (!pending) return;
            pending = false;
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
            image.onload = null;
            image.onerror = null;
            if (failure === undefined) {
                resolve(image);
                return;
            }
            image.removeAttribute("src");
            reject(failure);
        };
        const onAbort = () => done(new DOMException("图片读取已取消", "AbortError"));
        const timer = setTimeout(() => done(new Error("图片读取超时")), RASTER_TIMEOUT_MS);

        image.onload = () => done(image.naturalWidth > 0 && image.naturalHeight > 0 ? undefined : new Error("图片尺寸无效"));
        image.onerror = () => done(new Error("图片加载失败，无法处理该图片"));
        if (signal?.aborted) {
            onAbort();
            return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
        if (source.trim() === "") {
            done(new Error("图片地址为空"));
            return;
        }
        try {
            if (isNetworkAddress(source)) image.crossOrigin = "anonymous";
            image.src = source;
        } catch (error) {
            done(error instanceof Error ? error : new Error("图片地址无效"));
        }
    });
}

async function readOriginal(source: string, readBlob: BlobReader | undefined, signal: AbortSignal): Promise<Blob> {
    const stored = readBlob ? await readBlob() : null;
    signal.throwIfAborted();
    if (stored) return stored;
    if (source.trim() === "") throw new Error("原图资源不存在，请重新上传图片");
    const response = await fetchBackendOrExternal(source, { mode: "cors", credentials: "same-origin", signal });
    if (!response.ok) throw new Error(`原图读取失败（${response.status}）`);
    return response.blob();
}

/** 外部取消或超时都会立即结束等待，即使底层读取不响应取消信号。 */
async function runBounded<T>(outer: AbortSignal | undefined, timeoutMessage: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const local = new AbortController();
    const forwardAbort = () => local.abort(outer?.reason);
    outer?.addEventListener("abort", forwardAbort, { once: true });
    const timer = setTimeout(() => local.abort(new Error(timeoutMessage)), RASTER_TIMEOUT_MS);
    const stopped = new Promise<never>((_, reject) => {
        const fail = () => reject(local.signal.reason);
        if (local.signal.aborted) fail();
        else local.signal.addEventListener("abort", fail, { once: true });
    });
    try {
        return await Promise.race([work(local.signal), stopped]);
    } finally {
        clearTimeout(timer);
        outer?.removeEventListener("abort", forwardAbort);
    }
}

function isNetworkAddress(source: string) {
    const base = globalThis.location?.href;
    if (!base) return false;
    const { protocol } = new URL(source, base);
    return protocol === "http:" || protocol === "https:";
}

function noop() {}
