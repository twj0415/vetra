import { fetchBackendOrExternal } from "@/services/api/backend-fetch";
import { currentImageRotation, nextImageQuarterTurns, type CanvasImageRotation, type ImageQuarterTurns, type ImageRotationDirection, type RotationImage } from "@/lib/canvas/canvas-image-rotation";
import { assertUserScope, type CapturedUserScope } from "@/lib/user-scope-guard";
import { getImageBlob, uploadImage, type UploadedImage } from "@/services/image-storage";
import type { CanvasNodeData } from "@/types/canvas";

const MAX_ROTATION_PIXELS = 64_000_000;

async function readImageBlob(image: Pick<RotationImage, "content" | "storageKey">, signal?: AbortSignal) {
    const stored = image.storageKey ? await getImageBlob(image.storageKey) : null;
    if (stored) return stored;
    if (!image.content) throw new Error("原图读取失败");
    const response = await fetchBackendOrExternal(image.content, { credentials: "same-origin", signal });
    if (!response.ok) throw new Error(`原图读取失败（${response.status}）`);
    return response.blob();
}

function rotationVariant(image: UploadedImage) {
    return { content: image.url, storageKey: image.storageKey, width: image.width, height: image.height, bytes: image.bytes, mimeType: image.mimeType };
}

/** 整 90° 旋转只搬像素、不插值；导出 PNG 保留透明像素。 */
export async function rotateImageBlob(blob: Blob, quarterTurns: Exclude<ImageQuarterTurns, 0>) {
    const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    let canvas: OffscreenCanvas | HTMLCanvasElement | undefined;
    try {
        const { width, height } = bitmap;
        if (width * height > MAX_ROTATION_PIXELS) throw new Error("图片超过 6400 万像素，请先调整尺寸再旋转");
        const rotatedWidth = quarterTurns % 2 ? height : width;
        const rotatedHeight = quarterTurns % 2 ? width : height;
        canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(rotatedWidth, rotatedHeight) : Object.assign(document.createElement("canvas"), { width: rotatedWidth, height: rotatedHeight });
        const context = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
        if (!context) throw new Error("当前环境不支持图片旋转");
        context.imageSmoothingEnabled = false;
        if (quarterTurns === 1) context.setTransform(0, 1, -1, 0, height, 0);
        if (quarterTurns === 2) context.setTransform(-1, 0, 0, -1, width, height);
        if (quarterTurns === 3) context.setTransform(0, -1, 1, 0, 0, width);
        context.drawImage(bitmap, 0, 0);
        const result = "convertToBlob" in canvas
            ? await canvas.convertToBlob({ type: "image/png" })
            : await new Promise<Blob>((resolve, reject) => (canvas as HTMLCanvasElement).toBlob((png) => (png ? resolve(png) : reject(new Error("旋转图片导出失败"))), "image/png"));
        return { blob: result, width: rotatedWidth, height: rotatedHeight };
    } finally {
        bitmap.close();
        if (canvas) canvas.width = canvas.height = 0;
    }
}

/**
 * 计算节点旋转到下一个角度后的记录。每个原图最多生成 3 张角度图并缓存在记录里，
 * 来回切换直接复用；恢复原方向直接用原图，不重新编码。
 * 返回 null 表示角度没有变化。
 */
export async function prepareCanvasImageRotation(
    node: CanvasNodeData,
    direction: ImageRotationDirection,
    options: { expectedScope: CapturedUserScope; signal?: AbortSignal; assertCurrent?: () => void },
): Promise<{ rotation: CanvasImageRotation; pendingRemoteUpload: boolean } | null> {
    const check = () => {
        options.signal?.throwIfAborted();
        assertUserScope(options.expectedScope);
        options.assertCurrent?.();
    };
    check();
    const saved = currentImageRotation(node);
    const currentTurns = saved?.quarterTurns || 0;
    const quarterTurns = nextImageQuarterTurns(currentTurns, direction);
    if (quarterTurns === currentTurns) return null;
    if (saved && (quarterTurns === 0 || saved.variants?.[quarterTurns])) return { rotation: { ...saved, quarterTurns }, pendingRemoteUpload: false };
    const original: RotationImage = saved?.original || {
        content: node.metadata?.content || "",
        storageKey: node.metadata?.storageKey,
        width: node.metadata?.naturalWidth || node.width,
        height: node.metadata?.naturalHeight || node.height,
        bytes: node.metadata?.bytes,
        mimeType: node.metadata?.mimeType,
    };
    const blob = await readImageBlob(original, options.signal);
    check();
    const rendered = await rotateImageBlob(blob, quarterTurns as Exclude<ImageQuarterTurns, 0>);
    check();
    const uploaded = await uploadImage(rendered.blob, undefined, options.expectedScope);
    check();
    return {
        rotation: { original, quarterTurns, variants: { ...saved?.variants, [quarterTurns]: rotationVariant(uploaded) } },
        pendingRemoteUpload: Boolean(uploaded.pendingRemoteUpload),
    };
}
