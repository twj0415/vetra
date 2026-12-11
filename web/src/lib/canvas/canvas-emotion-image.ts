import type {
    CanvasEmotionEditRegion,
    CanvasEmotionImageArtifacts,
    CanvasFaceBox,
} from "@/lib/canvas/canvas-emotion";

export async function buildEmotionImageArtifacts(
    dataUrl: string,
    box: CanvasFaceBox,
    imageWidth: number,
    imageHeight: number,
): Promise<CanvasEmotionImageArtifacts> {
    const image = await loadImageBitmap(dataUrl);
    try {
        const width = image.width || imageWidth;
        const height = image.height || imageHeight;
        const normalized = clampFaceBox(box, width, height);
        const editRegion = resolveEmotionEditRegion(normalized, width, height);
        return {
            sourceDataUrl: drawSourceCrop(image, editRegion),
            maskDataUrl: drawFaceMask(normalized, editRegion),
            characterDataUrl: drawFaceCrop(image, normalized, width, height),
            editRegion,
            imageWidth: width,
            imageHeight: height,
        };
    } finally {
        image.close();
    }
}

export function emotionGenerationSize(region: CanvasEmotionEditRegion) {
    const ratio = region.width / Math.max(1, region.height);
    if (ratio >= 1.2) return "1536x1024";
    if (ratio <= 0.83) return "1024x1536";
    return "1024x1024";
}

export async function compositeEmotionImage(
    sourceDataUrl: string,
    generatedDataUrl: string,
    region: CanvasEmotionEditRegion,
    faceBox: CanvasFaceBox,
) {
    const [source, generated] = await Promise.all([loadImageBitmap(sourceDataUrl), loadImageBitmap(generatedDataUrl)]);
    try {
        const normalizedRegion = clampEditRegion(region, source.width, source.height);
        const normalizedFace = clampFaceBox(faceBox, source.width, source.height);
        const canvas = document.createElement("canvas");
        canvas.width = source.width;
        canvas.height = source.height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("浏览器无法合成表情编辑结果");
        context.drawImage(source, 0, 0);

        const generatedCanvas = document.createElement("canvas");
        generatedCanvas.width = normalizedRegion.width;
        generatedCanvas.height = normalizedRegion.height;
        const generatedContext = generatedCanvas.getContext("2d", { willReadFrequently: true });
        if (!generatedContext) throw new Error("浏览器无法读取表情生成结果");
        generatedContext.imageSmoothingEnabled = true;
        generatedContext.imageSmoothingQuality = "high";
        generatedContext.drawImage(generated, 0, 0, generated.width, generated.height, 0, 0, normalizedRegion.width, normalizedRegion.height);

        const sourcePixels = context.getImageData(normalizedRegion.x, normalizedRegion.y, normalizedRegion.width, normalizedRegion.height);
        const generatedPixels = generatedContext.getImageData(0, 0, normalizedRegion.width, normalizedRegion.height);
        const ellipse = emotionEditEllipse(normalizedFace, normalizedRegion);
        const gains = sampleEdgeColorGains(sourcePixels.data, generatedPixels.data, normalizedRegion.width, normalizedRegion.height, ellipse);
        blendEmotionPixels(sourcePixels.data, generatedPixels.data, normalizedRegion.width, normalizedRegion.height, ellipse, gains);
        context.putImageData(sourcePixels, normalizedRegion.x, normalizedRegion.y);
        return canvas.toDataURL("image/png");
    } finally {
        source.close();
        generated.close();
    }
}

export function clampFaceBox(box: CanvasFaceBox, imageWidth: number, imageHeight: number): CanvasFaceBox {
    const x = Math.max(0, Math.min(imageWidth - 1, box.x));
    const y = Math.max(0, Math.min(imageHeight - 1, box.y));
    return {
        ...box,
        x,
        y,
        width: Math.max(1, Math.min(imageWidth - x, box.width)),
        height: Math.max(1, Math.min(imageHeight - y, box.height)),
    };
}

function resolveEmotionEditRegion(box: CanvasFaceBox, imageWidth: number, imageHeight: number): CanvasEmotionEditRegion {
    const left = Math.floor(Math.max(0, box.x - box.width * 0.85));
    const top = Math.floor(Math.max(0, box.y - box.height * 0.75));
    const right = Math.ceil(Math.min(imageWidth, box.x + box.width * 1.85));
    const bottom = Math.ceil(Math.min(imageHeight, box.y + box.height * 2));
    return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}

function clampEditRegion(region: CanvasEmotionEditRegion, imageWidth: number, imageHeight: number): CanvasEmotionEditRegion {
    const x = Math.max(0, Math.min(imageWidth - 1, Math.round(region.x)));
    const y = Math.max(0, Math.min(imageHeight - 1, Math.round(region.y)));
    return {
        x,
        y,
        width: Math.max(1, Math.min(imageWidth - x, Math.round(region.width))),
        height: Math.max(1, Math.min(imageHeight - y, Math.round(region.height))),
    };
}

function drawSourceCrop(image: ImageBitmap, region: CanvasEmotionEditRegion) {
    const canvas = document.createElement("canvas");
    canvas.width = region.width;
    canvas.height = region.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器无法裁切头部编辑区域");
    context.drawImage(image, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height);
    return canvas.toDataURL("image/png");
}

function drawFaceMask(box: CanvasFaceBox, region: CanvasEmotionEditRegion) {
    const canvas = document.createElement("canvas");
    canvas.width = region.width;
    canvas.height = region.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器无法创建人脸编辑蒙版");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, region.width, region.height);
    const ellipse = emotionEditEllipse(box, region);
    context.globalCompositeOperation = "destination-out";
    context.beginPath();
    context.ellipse(ellipse.centerX, ellipse.centerY, ellipse.radiusX, ellipse.radiusY, 0, 0, Math.PI * 2);
    context.fill();
    return canvas.toDataURL("image/png");
}

type EmotionEditEllipse = { centerX: number; centerY: number; radiusX: number; radiusY: number };

function emotionEditEllipse(box: CanvasFaceBox, region: CanvasEmotionEditRegion): EmotionEditEllipse {
    const localX = box.x - region.x;
    const localY = box.y - region.y;
    const expandX = box.width * 0.22;
    const expandTop = box.height * 0.28;
    const expandBottom = box.height * 0.2;
    const width = box.width + expandX * 2;
    const height = box.height + expandTop + expandBottom;
    return {
        centerX: localX + box.width / 2,
        centerY: localY - expandTop + height / 2,
        radiusX: Math.max(1, width / 2),
        radiusY: Math.max(1, height / 2),
    };
}

function sampleEdgeColorGains(
    source: Uint8ClampedArray,
    generated: Uint8ClampedArray,
    width: number,
    height: number,
    ellipse: EmotionEditEllipse,
): [number, number, number] {
    const sourceSum = [0, 0, 0];
    const generatedSum = [0, 0, 0];
    let count = 0;
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const distance = ellipseDistance(x, y, ellipse);
            if (distance < 0.72 || distance > 0.96) continue;
            const index = (y * width + x) * 4;
            for (let channel = 0; channel < 3; channel += 1) {
                sourceSum[channel] += source[index + channel];
                generatedSum[channel] += generated[index + channel];
            }
            count += 1;
        }
    }
    if (count < 32) return [1, 1, 1];
    return sourceSum.map((sum, channel) => clamp(sum / Math.max(1, generatedSum[channel]), 0.78, 1.22)) as [number, number, number];
}

function blendEmotionPixels(
    source: Uint8ClampedArray,
    generated: Uint8ClampedArray,
    width: number,
    height: number,
    ellipse: EmotionEditEllipse,
    gains: [number, number, number],
) {
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const alpha = emotionFeatherAlpha(ellipseDistance(x, y, ellipse));
            if (alpha <= 0) continue;
            const index = (y * width + x) * 4;
            const correctionStrength = 0.42 + (1 - alpha) * 0.58;
            for (let channel = 0; channel < 3; channel += 1) {
                const gain = 1 + (gains[channel] - 1) * correctionStrength;
                const corrected = clamp(generated[index + channel] * gain, 0, 255);
                source[index + channel] = Math.round(source[index + channel] * (1 - alpha) + corrected * alpha);
            }
            source[index + 3] = Math.round(source[index + 3] * (1 - alpha) + generated[index + 3] * alpha);
        }
    }
}

function ellipseDistance(x: number, y: number, ellipse: EmotionEditEllipse) {
    const dx = (x + 0.5 - ellipse.centerX) / ellipse.radiusX;
    const dy = (y + 0.5 - ellipse.centerY) / ellipse.radiusY;
    return Math.sqrt(dx * dx + dy * dy);
}

function emotionFeatherAlpha(distance: number) {
    if (distance <= 0.7) return 1;
    if (distance >= 1) return 0;
    const t = (distance - 0.7) / 0.3;
    return 1 - t * t * (3 - 2 * t);
}

function drawFaceCrop(image: ImageBitmap, box: CanvasFaceBox, imageWidth: number, imageHeight: number) {
    const paddingX = box.width * 0.45;
    const paddingTop = box.height * 0.35;
    const paddingBottom = box.height * 0.65;
    const sx = Math.max(0, Math.floor(box.x - paddingX));
    const sy = Math.max(0, Math.floor(box.y - paddingTop));
    const sw = Math.max(1, Math.min(imageWidth - sx, Math.ceil(box.width + paddingX * 2)));
    const sh = Math.max(1, Math.min(imageHeight - sy, Math.ceil(box.height + paddingTop + paddingBottom)));
    const canvas = document.createElement("canvas");
    canvas.width = 384;
    canvas.height = 384;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器无法创建人物参考图");
    context.fillStyle = "#111";
    context.fillRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min(canvas.width / sw, canvas.height / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    context.drawImage(image, sx, sy, sw, sh, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
    return canvas.toDataURL("image/jpeg", 0.9);
}

async function loadImageBitmap(dataUrl: string) {
    const response = await fetch(dataUrl);
    if (!response.ok) throw new Error("无法读取源图片，请重新上传后再试");
    return createImageBitmap(await response.blob());
}

function clamp(value: number, min: number, max: number) {
    return Math.max(min, Math.min(max, value));
}
