import { loadRasterImage } from "@/lib/image-raster";
import { planImageTiles, resolveCropPixels, resolveUpscaleSize, type ImageCropRect, type ImageSplitParams, type ImageSplitPiece, type ImageUpscaleAlgorithm, type ImageUpscaleParams } from "./image-operation-plan";

export { MAX_UPSCALE_LONG_EDGE, resolveUpscaleSize } from "./image-operation-plan";
export type { ImageCropRect, ImageSplitParams, ImageSplitPiece, ImageUpscaleAlgorithm, ImageUpscaleParams } from "./image-operation-plan";

export type ImageAngleTransform = {
    horizontalAngle: number;
    pitchAngle: number;
    cameraDistance: number;
    wideAngle: boolean;
};

export async function cropDataUrl(dataUrl: string, crop?: ImageCropRect, signal?: AbortSignal) {
    const image = await loadRasterImage(dataUrl, signal);
    const region = resolveCropPixels({ width: image.naturalWidth, height: image.naturalHeight }, crop);
    signal?.throwIfAborted();
    return encodePng(drawResizeCanvas(image, region.width, region.height, region.width, region.height, "nearest", region.x, region.y));
}

/** Upload each tile before rendering the next, rather than retaining every encoded tile. */
export async function* splitImageDataUrl(dataUrl: string, params: ImageSplitParams, signal?: AbortSignal): AsyncGenerator<ImageSplitPiece> {
    const image = await loadRasterImage(dataUrl, signal);
    const regions = planImageTiles({ width: image.naturalWidth, height: image.naturalHeight }, params);
    for (const region of regions) {
        signal?.throwIfAborted();
        yield { row: region.row, column: region.column, dataUrl: encodePng(drawResizeCanvas(image, region.width, region.height, region.width, region.height, "nearest", region.x, region.y)) };
    }
}

export async function splitDataUrl(dataUrl: string, params: ImageSplitParams, signal?: AbortSignal): Promise<ImageSplitPiece[]> {
    const pieces: ImageSplitPiece[] = [];
    for await (const piece of splitImageDataUrl(dataUrl, params, signal)) pieces.push(piece);
    return pieces;
}

export async function transformAngleDataUrl(dataUrl: string, params: ImageAngleTransform, signal?: AbortSignal) {
    const image = await loadRasterImage(dataUrl, signal);
    const canvas = document.createElement("canvas");
    const padding = Math.round(Math.max(image.width, image.height) * 0.18);
    canvas.width = image.width + padding * 2;
    canvas.height = image.height + padding * 2;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器无法创建图片处理画布");
    context.clearRect(0, 0, canvas.width, canvas.height);

    const horizontal = params.horizontalAngle / 60;
    const pitch = params.pitchAngle / 45;
    const distanceScale = 1.12 - params.cameraDistance * 0.035;
    const wideScale = params.wideAngle ? 0.88 : 1;
    const scale = Math.max(0.64, Math.min(1.1, distanceScale * wideScale));
    const width = image.width * scale * (1 - Math.abs(horizontal) * 0.28);
    const height = image.height * scale * (1 - Math.abs(pitch) * 0.18);
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const skewX = horizontal * image.width * 0.18;
    const skewY = pitch * image.height * 0.12;
    const x = cx - width / 2 + horizontal * padding * 0.5;
    const y = cy - height / 2 + pitch * padding * 0.45;

    context.save();
    context.setTransform(1, pitch * 0.08, horizontal * -0.1, 1, 0, 0);
    context.drawImage(image, x + skewX, y + skewY, width, height);
    context.restore();

    if (params.wideAngle) {
        const gradient = context.createRadialGradient(cx, cy, Math.min(canvas.width, canvas.height) * 0.2, cx, cy, Math.max(canvas.width, canvas.height) * 0.62);
        gradient.addColorStop(0, "rgba(255,255,255,0)");
        gradient.addColorStop(1, "rgba(0,0,0,0.18)");
        context.fillStyle = gradient;
        context.fillRect(0, 0, canvas.width, canvas.height);
    }

    return encodePng(canvas);
}

export async function upscaleDataUrl(dataUrl: string, params: ImageUpscaleParams, signal?: AbortSignal) {
    if (!["nearest", "bilinear", "high"].includes(params.algorithm)) throw new RangeError("不支持的图片插值方式");
    const image = await loadRasterImage(dataUrl, signal);
    const { width, height } = resolveUpscaleSize(image.naturalWidth, image.naturalHeight, params.targetLongEdge);
    signal?.throwIfAborted();
    return params.algorithm === "high" ? drawStepUpscale(image, width, height) : encodePng(drawResizeCanvas(image, image.naturalWidth, image.naturalHeight, width, height, params.algorithm));
}

function drawStepUpscale(image: HTMLImageElement, width: number, height: number) {
    let source: HTMLImageElement | HTMLCanvasElement = image;
    let sourceWidth = image.naturalWidth;
    let sourceHeight = image.naturalHeight;
    try {
        while (sourceWidth * 2 < width && sourceHeight * 2 < height) {
            const next = drawResizeCanvas(source, sourceWidth, sourceHeight, sourceWidth * 2, sourceHeight * 2, "high");
            if (source !== image) { source.width = 0; source.height = 0; }
            source = next;
            sourceWidth *= 2;
            sourceHeight *= 2;
        }
        return encodePng(drawResizeCanvas(source, sourceWidth, sourceHeight, width, height, "high"));
    } finally {
        if (source !== image) { source.width = 0; source.height = 0; }
    }
}

function drawResizeCanvas(source: CanvasImageSource, sourceWidth: number, sourceHeight: number, width: number, height: number, algorithm: ImageUpscaleAlgorithm, x = 0, y = 0) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) { canvas.width = 0; canvas.height = 0; throw new Error("浏览器无法创建图片处理画布"); }
    try {
        context.imageSmoothingEnabled = algorithm !== "nearest";
        context.imageSmoothingQuality = algorithm === "bilinear" ? "medium" : "high";
        context.drawImage(source, x, y, sourceWidth, sourceHeight, 0, 0, width, height);
        return canvas;
    } catch (error) {
        canvas.width = 0;
        canvas.height = 0;
        throw error;
    }
}

function encodePng(canvas: HTMLCanvasElement) {
    try {
        const result = canvas.toDataURL("image/png");
        if (!result.startsWith("data:image/png;base64,")) throw new Error("图片导出失败，请缩小处理尺寸后重试");
        return result;
    } finally {
        canvas.width = 0;
        canvas.height = 0;
    }
}
