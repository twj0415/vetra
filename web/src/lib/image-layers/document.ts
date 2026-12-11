export type ImageLayer = {
    id: string;
    name: string;
    image: Blob;
    mimeType?: "image/png" | "image/jpeg";
    storageKey?: string;
    imageWidth?: number;
    imageHeight?: number;
    renderWidth?: number;
    renderHeight?: number;
    isBase?: boolean;
    zIndex?: number;
    description?: string;
    modelSize?: string;
    outputFormat?: string;
    left: number;
    top: number;
    visible: boolean;
    opacity: number;
    locked?: boolean;
    initialLeft?: number;
    initialTop?: number;
};

export type ImageLayersDocument = {
    version: 1;
    width: number;
    height: number;
    taskId?: string;
    model?: string;
    /** 与 Qwen 合成示例一致，数组从底至顶排列。 */
    layers: ImageLayer[];
};

// 保守的首版预算，须在目标低配设备验收后调整。
export const IMAGE_LAYERS_LIMITS = {
    maxLayers: 17,
    maxDimension: 8192,
    maxPixels: 16_000_000,
    maxInputBytes: 64 * 1024 * 1024,
    maxHeaderBytes: 1024 * 1024,
    maxEstimatedBytes: 256 * 1024 * 1024,
    maxOutputBytes: 128 * 1024 * 1024,
} as const;

export function imageLayersEstimatedBytes(width: number, height: number, layers: number | readonly Pick<ImageLayer, "imageWidth" | "imageHeight" | "renderWidth" | "renderHeight">[]) {
    const canvasPixels = width * height;
    const layerPixels = typeof layers === "number"
        ? canvasPixels * layers * 3
        : layers.reduce((total, layer) => {
            const sourcePixels = (layer.imageWidth ?? width) * (layer.imageHeight ?? height);
            const renderPixels = (layer.renderWidth ?? layer.imageWidth ?? width) * (layer.renderHeight ?? layer.imageHeight ?? height);
            return total + sourcePixels + renderPixels * 2;
        }, 0);
    return (canvasPixels * 8 + layerPixels) * 4;
}

export function validateImageLayersDocument(document: ImageLayersDocument) {
    const { width, height, layers } = document;
    // ag-psd 31.0.3 的单像素宽 RLE 写入读回异常，暂拒绝此边界而不输出损坏文件。
    if (document.version !== 1 || !Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 1
        || width > IMAGE_LAYERS_LIMITS.maxDimension || height > IMAGE_LAYERS_LIMITS.maxDimension
        || width * height > IMAGE_LAYERS_LIMITS.maxPixels) throw new Error("图层画布尺寸无效或超出本地导出限制（宽度至少 2 像素）");
    if (!Array.isArray(layers) || layers.length < 2 || layers.length > IMAGE_LAYERS_LIMITS.maxLayers) throw new Error("需要 2～17 个独立图层");
    const ids = new Set<string>();
    let bytes = 0;
    for (const layer of layers) {
        if (!layer.id?.trim() || ids.has(layer.id)) throw new Error("图层标识为空或重复");
        ids.add(layer.id);
        if (!layer.name?.trim() || layer.name.length > 128 || /[\x00-\x1f]/.test(layer.name)) throw new Error("图层名称须为 1～128 个字符且不能含控制字符");
        const mimeType = layer.mimeType || layer.image?.type;
        if (!(layer.image instanceof Blob) || !layer.image.size || !["image/png", "image/jpeg"].includes(mimeType || "") || mimeType === "image/jpeg" && !layer.isBase) throw new Error("图层须为 PNG；仅底图可使用 JPEG");
        if (layer.image.type && layer.image.type !== mimeType) throw new Error("图层声明格式与资源格式不一致");
        for (const dimension of [layer.imageWidth, layer.imageHeight, layer.renderWidth, layer.renderHeight]) {
            if (dimension != null && (!Number.isSafeInteger(dimension) || dimension < 1 || dimension > IMAGE_LAYERS_LIMITS.maxDimension)) throw new Error("图层像素尺寸无效或超出编辑范围");
        }
        if (!Number.isSafeInteger(layer.left) || !Number.isSafeInteger(layer.top)
            || Math.abs(layer.left) > IMAGE_LAYERS_LIMITS.maxDimension || Math.abs(layer.top) > IMAGE_LAYERS_LIMITS.maxDimension) throw new Error("图层位置无效或超出编辑范围");
        if (typeof layer.visible !== "boolean" || !Number.isFinite(layer.opacity) || layer.opacity < 0 || layer.opacity > 1 || layer.locked != null && typeof layer.locked !== "boolean") throw new Error("图层显隐、锁定或透明度无效");
        bytes += layer.image.size;
    }
    if (bytes > IMAGE_LAYERS_LIMITS.maxInputBytes || imageLayersEstimatedBytes(width, height, layers) + bytes > IMAGE_LAYERS_LIMITS.maxEstimatedBytes) {
        throw new Error("图层预计内存占用过高，请减少图层或图片尺寸");
    }
}

export function readPngDimensions(bytes: Uint8Array) {
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (bytes.length < 33 || !signature.every((value, i) => bytes[i] === value)) throw new Error("不是有效的 PNG 文件");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) throw new Error("PNG 缺少有效 IHDR");
    return { width: view.getUint32(16), height: view.getUint32(20) };
}

export function readImageDimensions(bytes: Uint8Array, mimeType: string) {
    if (mimeType === "image/png") return readPngDimensions(bytes);
    if (mimeType !== "image/jpeg" || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error("不支持的图层图片格式");
    const frameMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
    let offset = 2;
    while (offset + 4 <= bytes.length) {
        if (bytes[offset++] !== 0xff) continue;
        while (offset < bytes.length && bytes[offset] === 0xff) offset++;
        if (offset >= bytes.length) break;
        const marker = bytes[offset++];
        if (marker === 0xd9 || marker === 0xda) break;
        if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
        if (offset + 2 > bytes.length) break;
        const length = bytes[offset] * 256 + bytes[offset + 1];
        if (length < 2 || offset + length > bytes.length) break;
        if (frameMarkers.has(marker)) {
            if (length < 7) break;
            const height = bytes[offset + 3] * 256 + bytes[offset + 4];
            const width = bytes[offset + 5] * 256 + bytes[offset + 6];
            if (width && height) return { width, height };
            break;
        }
        offset += length;
    }
    throw new Error("JPEG 缺少有效尺寸信息");
}

export async function readImageBlobDimensions(blob: Blob, mimeType: string) {
    return readImageDimensions(new Uint8Array(await blob.slice(0, IMAGE_LAYERS_LIMITS.maxHeaderBytes).arrayBuffer()), mimeType);
}

export async function imageLayersDocumentFromPngs(files: readonly File[], signal?: AbortSignal): Promise<ImageLayersDocument> {
    if (files.length < 2 || files.length > IMAGE_LAYERS_LIMITS.maxLayers) throw new Error("请选择 2～17 张同尺寸 PNG，按底层到顶层排列");
    const document: ImageLayersDocument = { version: 1, width: 0, height: 0, layers: [] };
    let total = 0;
    for (const [index, file] of files.entries()) {
        signal?.throwIfAborted();
        total += file.size;
        if (!file.size || total > IMAGE_LAYERS_LIMITS.maxInputBytes) throw new Error("PNG 为空或累计超过 64 MiB");
        const dimensions = readPngDimensions(new Uint8Array(await file.slice(0, 33).arrayBuffer()));
        signal?.throwIfAborted();
        if (!index) Object.assign(document, dimensions);
        if (document.width !== dimensions.width || document.height !== dimensions.height) throw new Error("图层尺寸不一致，不能自动缩放拼装");
        document.layers.push({ id: `layer-${index + 1}`, name: file.name.replace(/\.png$/i, "").slice(0, 128) || `图层 ${index + 1}`, image: file.slice(0, file.size, "image/png"), mimeType: "image/png", imageWidth: dimensions.width, imageHeight: dimensions.height, renderWidth: dimensions.width, renderHeight: dimensions.height, left: 0, top: 0, opacity: 1, visible: true });
    }
    validateImageLayersDocument(document);
    return document;
}
