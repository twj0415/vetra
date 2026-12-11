import { writePsdUint8Array, type Layer, type PixelData } from "ag-psd";
import { IMAGE_LAYERS_LIMITS, readImageBlobDimensions, validateImageLayersDocument, type ImageLayer, type ImageLayersDocument } from "./document";

export type ImageLayersExport = { psd: Blob; preview: Blob; elapsedMs: number };
export type DecodedLayer = { width: number; height: number; data: Uint8ClampedArray };
type DecodeLayer = (blob: Blob) => Promise<DecodedLayer>;
type EncodePreview = (image: PixelData) => Promise<Blob>;
type ReportProgress = (completed: number, total: number) => void;

// Qwen 官方 app.py / combine_layers.py 的独立 TypeScript 实现，来源见 THIRD_PARTY_NOTICES。
// 保留底至顶 source-over 合成；不引入模型加载、CUDA、缩放或 Gradio。
export function compositeLayer(target: Uint8ClampedArray, source: ArrayLike<number>, opacity: number, width = target.length / 4, height = 1, left = 0, top = 0, sourceWidth = width, sourceHeight = height) {
    for (let y = Math.max(0, top); y < Math.min(height, top + sourceHeight); y++) {
      for (let x = Math.max(0, left); x < Math.min(width, left + sourceWidth); x++) {
        const i = (y * width + x) * 4;
        const s = ((y - top) * sourceWidth + x - left) * 4;
        const alpha = source[s + 3] / 255 * opacity;
        if (alpha === 0) continue;
        const behind = target[i + 3] / 255 * (1 - alpha);
        const combined = alpha + behind;
        for (let c = 0; c < 3; c++) target[i + c] = (source[s + c] * alpha + target[i + c] * behind) / combined;
        target[i + 3] = combined * 255;
      }
    }
}

// 双线性只取 4 个点，缩小超过 2 倍会跳过像素、出锯齿。Seedream 小元素图层按接近档位的分辨率返回，
// 常需缩小 2～4 倍，因此按每个目标像素覆盖的源像素面积加权平均（预乘 alpha）。
function downscaleLayer(source: DecodedLayer, width: number, height: number): PixelData {
    const output = new Uint8ClampedArray(width * height * 4);
    const scaleX = source.width / width, scaleY = source.height / height;
    for (let y = 0; y < height; y++) {
        const top = y * scaleY, bottom = top + scaleY;
        const lastY = Math.min(source.height, Math.ceil(bottom));
        for (let x = 0; x < width; x++) {
            const left = x * scaleX, right = left + scaleX;
            const lastX = Math.min(source.width, Math.ceil(right));
            let red = 0, green = 0, blue = 0, alpha = 0, area = 0;
            for (let sourceY = Math.floor(top); sourceY < lastY; sourceY++) {
                const coverY = Math.min(bottom, sourceY + 1) - Math.max(top, sourceY);
                for (let sourceX = Math.floor(left); sourceX < lastX; sourceX++) {
                    const weight = coverY * (Math.min(right, sourceX + 1) - Math.max(left, sourceX));
                    const offset = (sourceY * source.width + sourceX) * 4;
                    const weightedAlpha = source.data[offset + 3] * weight;
                    red += source.data[offset] * weightedAlpha;
                    green += source.data[offset + 1] * weightedAlpha;
                    blue += source.data[offset + 2] * weightedAlpha;
                    alpha += weightedAlpha;
                    area += weight;
                }
            }
            const targetOffset = (y * width + x) * 4;
            output[targetOffset + 3] = alpha / area;
            if (!alpha) continue;
            output[targetOffset] = red / alpha;
            output[targetOffset + 1] = green / alpha;
            output[targetOffset + 2] = blue / alpha;
        }
    }
    return { width, height, data: output };
}

function resizeLayer(source: DecodedLayer, width: number, height: number): PixelData {
    if (source.width === width && source.height === height) return { width, height, data: source.data };
    const scaleX = source.width / width, scaleY = source.height / height;
    if (scaleX >= 1 && scaleY >= 1 && Math.max(scaleX, scaleY) > 2) return downscaleLayer(source, width, height);
    const output = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
        const sourceY = Math.min(source.height - 1, (y + 0.5) * scaleY - 0.5);
        const y0 = Math.max(0, Math.floor(sourceY)), y1 = Math.min(source.height - 1, y0 + 1), fy = Math.max(0, sourceY - y0);
        for (let x = 0; x < width; x++) {
            const sourceX = Math.min(source.width - 1, (x + 0.5) * scaleX - 0.5);
            const x0 = Math.max(0, Math.floor(sourceX)), x1 = Math.min(source.width - 1, x0 + 1), fx = Math.max(0, sourceX - x0);
            const targetOffset = (y * width + x) * 4;
            const topLeft = (y0 * source.width + x0) * 4, topRight = (y0 * source.width + x1) * 4;
            const bottomLeft = (y1 * source.width + x0) * 4, bottomRight = (y1 * source.width + x1) * 4;
            const weightTopLeft = (1 - fx) * (1 - fy), weightTopRight = fx * (1 - fy);
            const weightBottomLeft = (1 - fx) * fy, weightBottomRight = fx * fy;
            const alphaTopLeft = source.data[topLeft + 3] / 255, alphaTopRight = source.data[topRight + 3] / 255;
            const alphaBottomLeft = source.data[bottomLeft + 3] / 255, alphaBottomRight = source.data[bottomRight + 3] / 255;
            const alpha = alphaTopLeft * weightTopLeft + alphaTopRight * weightTopRight + alphaBottomLeft * weightBottomLeft + alphaBottomRight * weightBottomRight;
            output[targetOffset + 3] = alpha * 255;
            if (!alpha) continue;
            for (let channel = 0; channel < 3; channel++) {
                const premultiplied = source.data[topLeft + channel] * alphaTopLeft * weightTopLeft
                    + source.data[topRight + channel] * alphaTopRight * weightTopRight
                    + source.data[bottomLeft + channel] * alphaBottomLeft * weightBottomLeft
                    + source.data[bottomRight + channel] * alphaBottomRight * weightBottomRight;
                output[targetOffset + channel] = premultiplied / alpha;
            }
        }
    }
    return { width, height, data: output };
}

async function renderLayer(item: ImageLayer, decode: DecodeLayer): Promise<PixelData> {
    const mimeType = item.mimeType || item.image.type;
    const dimensions = await readImageBlobDimensions(item.image, mimeType);
    if (item.imageWidth != null && dimensions.width !== item.imageWidth || item.imageHeight != null && dimensions.height !== item.imageHeight) throw new Error(`图层「${item.name}」文件尺寸与记录不一致`);
    const decoded = await decode(item.image);
    if (decoded.width !== dimensions.width || decoded.height !== dimensions.height || decoded.data.length !== dimensions.width * dimensions.height * 4) throw new Error(`图层「${item.name}」解码尺寸异常`);
    return resizeLayer(decoded, item.renderWidth ?? dimensions.width, item.renderHeight ?? dimensions.height);
}

function compositeInto(composite: PixelData, document: ImageLayersDocument, item: ImageLayer, imageData: PixelData) {
    compositeLayer(composite.data as Uint8ClampedArray, imageData.data, item.opacity, document.width, document.height, item.left, item.top, imageData.width, imageData.height);
}

const emptyComposite = (document: ImageLayersDocument): PixelData => ({ width: document.width, height: document.height, data: new Uint8ClampedArray(document.width * document.height * 4) });

export async function encodeImageLayers(document: ImageLayersDocument, decode: DecodeLayer, preview: EncodePreview, progress?: ReportProgress): Promise<ImageLayersExport> {
    validateImageLayersDocument(document);
    const started = performance.now();
    const composite = emptyComposite(document);
    const children: Layer[] = [];
    for (const [index, item] of document.layers.entries()) {
        const imageData = await renderLayer(item, decode);
        if (item.visible) compositeInto(composite, document, item, imageData);
        children.push({ name: item.name, left: item.left, top: item.top, hidden: !item.visible, opacity: item.opacity, protected: { position: item.locked }, blendMode: "normal", imageData });
        progress?.(index + 1, document.layers.length);
    }
    // ag-psd 的 children 按底至顶写入；保留不可见图层，不用原图遮盖合成结果。
    const bytes = writePsdUint8Array({ width: document.width, height: document.height, imageData: composite, children }, { noBackground: true, generateThumbnail: false, trimImageData: false, compress: false });
    if (bytes.byteLength > IMAGE_LAYERS_LIMITS.maxOutputBytes) throw new Error("PSD 超过本地导出大小限制");
    const psd = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/vnd.adobe.photoshop" });
    // PNG 预览前释放图层位图引用，减少额外画布与位图重叠。
    children.length = 0;
    return { psd, preview: await preview(composite), elapsedMs: Math.round(performance.now() - started) };
}

/** 只生成合成 PNG：保存作品和下载合成图用不到 PSD，跳过隐藏层，也不同时持有全部图层像素。 */
export async function compositeImageLayers(document: ImageLayersDocument, decode: DecodeLayer, preview: EncodePreview, progress?: ReportProgress): Promise<Blob> {
    validateImageLayersDocument(document);
    const composite = emptyComposite(document);
    for (const [index, item] of document.layers.entries()) {
        if (item.visible) compositeInto(composite, document, item, await renderLayer(item, decode));
        progress?.(index + 1, document.layers.length);
    }
    return preview(composite);
}
