import { IMAGE_LAYERS_LIMITS, imageLayersEstimatedBytes, readImageBlobDimensions, validateImageLayersDocument, type ImageLayer, type ImageLayersDocument } from "./document";

/** 可持久化的作品合同；图片只保存工作区资源引用。 */
export type ImageLayersWork = {
    version: 1;
    sourceResourceId: string;
    width: number;
    height: number;
    taskId?: string;
    model?: string;
    layers: Array<Omit<ImageLayer, "image" | "storageKey"> & { storageKey: string }>;
};

export function parseImageLayersWork(value: unknown): ImageLayersWork {
    if (!value || typeof value !== "object") throw new Error("分层作品数据无效");
    const work = value as ImageLayersWork;
    if (work.version !== 1 || typeof work.sourceResourceId !== "string" || !work.sourceResourceId.trim() || !Array.isArray(work.layers) || work.layers.length < 2 || work.layers.length > IMAGE_LAYERS_LIMITS.maxLayers) throw new Error("分层作品数据无效");
    if (!Number.isSafeInteger(work.width) || !Number.isSafeInteger(work.height) || work.width < 2 || work.height < 1 || work.width > 8192 || work.height > 8192 || work.width * work.height > IMAGE_LAYERS_LIMITS.maxPixels || imageLayersEstimatedBytes(work.width, work.height, work.layers) > IMAGE_LAYERS_LIMITS.maxEstimatedBytes) throw new Error("分层作品尺寸超出限制");
    const ids = new Set<string>();
    for (const layer of work.layers) {
        if (!layer || typeof layer.id !== "string" || !layer.id.trim() || ids.has(layer.id) || typeof layer.name !== "string" || !layer.name.trim() || layer.name.length > 128 || typeof layer.storageKey !== "string" || !layer.storageKey.startsWith("resource:") || !layer.storageKey.slice(9)) throw new Error("分层作品图层数据无效");
        ids.add(layer.id);
        for (const dimension of [layer.imageWidth, layer.imageHeight, layer.renderWidth, layer.renderHeight]) if (dimension != null && (!Number.isSafeInteger(dimension) || dimension < 1 || dimension > IMAGE_LAYERS_LIMITS.maxDimension)) throw new Error("分层作品像素尺寸无效");
        if (layer.mimeType != null && layer.mimeType !== "image/png" && layer.mimeType !== "image/jpeg" || layer.mimeType === "image/jpeg" && !layer.isBase) throw new Error("分层作品图片格式无效");
        if (![layer.left, layer.top, layer.initialLeft ?? 0, layer.initialTop ?? 0].every(n => Number.isSafeInteger(n) && Math.abs(n) <= 8192) || typeof layer.visible !== "boolean" || !Number.isFinite(layer.opacity) || layer.opacity < 0 || layer.opacity > 1 || layer.locked != null && typeof layer.locked !== "boolean") throw new Error("分层作品位置或透明度无效");
    }
    return work;
}

export function imageLayersWorkFromDocument(document: ImageLayersDocument, sourceResourceId: string): ImageLayersWork {
    validateImageLayersDocument(document);
    if (!sourceResourceId) throw new Error("缺少拆层原图资源");
    return {
        version: 1, sourceResourceId, width: document.width, height: document.height, taskId: document.taskId, model: document.model,
        layers: document.layers.map(({ image: _image, storageKey, ...layer }) => {
            if (!storageKey?.startsWith("resource:") || !storageKey.slice(9)) throw new Error("图层尚未保存为工作区资源");
            return { ...layer, id: layer.id, name: layer.name, left: layer.left, top: layer.top, visible: layer.visible, opacity: layer.opacity, locked: Boolean(layer.locked), storageKey, initialLeft: layer.initialLeft ?? 0, initialTop: layer.initialTop ?? 0 };
        }),
    };
}

export async function loadImageLayersWork(work: ImageLayersWork, read: (key: string) => Promise<Blob | null>, signal: AbortSignal): Promise<ImageLayersDocument> {
    parseImageLayersWork(work);
    const layers: ImageLayer[] = [];
    let bytes = 0;
    for (const layer of work.layers) {
        signal.throwIfAborted();
        if (!layer.storageKey?.startsWith("resource:") || !layer.storageKey.slice(9)) throw new Error("图层资源引用无效");
        const image = await read(layer.storageKey);
        signal.throwIfAborted();
        if (!image) throw new Error(`无法读取图层「${layer.name}」`);
        bytes += image.size;
        if (bytes > IMAGE_LAYERS_LIMITS.maxInputBytes || bytes + imageLayersEstimatedBytes(work.width, work.height, work.layers) > IMAGE_LAYERS_LIMITS.maxEstimatedBytes) throw new Error("图层资源超出本地内存限制");
        const mimeType = layer.mimeType || (image.type === "image/jpeg" ? "image/jpeg" : "image/png");
        if (image.type && image.type !== mimeType) throw new Error("图层资源格式与作品记录不一致");
        const dimensions = await readImageBlobDimensions(image, mimeType);
        if (layer.imageWidth != null && dimensions.width !== layer.imageWidth || layer.imageHeight != null && dimensions.height !== layer.imageHeight) throw new Error("图层图片尺寸与作品记录不一致");
        if (!layer.isBase && mimeType !== "image/png") throw new Error("独立图层必须使用 PNG");
        if (!layer.isBase && ![4, 6].includes(new Uint8Array(await image.slice(0, 26).arrayBuffer())[25])) throw new Error("独立图层 PNG 缺少透明通道");
        layers.push({ ...layer, mimeType, imageWidth: dimensions.width, imageHeight: dimensions.height, image: image.slice(0, image.size, mimeType) });
    }
    const document: ImageLayersDocument = { version: 1, width: work.width, height: work.height, taskId: work.taskId, model: work.model, layers };
    validateImageLayersDocument(document);
    return document;
}
