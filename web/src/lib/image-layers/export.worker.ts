/// <reference lib="webworker" />
import type { PixelData } from "ag-psd";
import { compositeImageLayers, encodeImageLayers, type DecodedLayer } from "./encode";
import type { ImageLayersDocument } from "./document";
import { archiveImageLayers } from "./archive";
import { getErrorMessage } from "@/lib/errors";

/** psd：PSD 与合成图；preview：只出合成图；archive：原始 PNG 图层包。 */
export type ImageLayersExportKind = "psd" | "preview" | "archive";

async function decode(blob: Blob): Promise<DecodedLayer> {
    const bitmap = await createImageBitmap(blob);
    try {
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("当前运行环境不支持图层解码");
        context.drawImage(bitmap, 0, 0);
        const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
        canvas.width = canvas.height = 1;
        return image;
    } finally { bitmap.close(); }
}

async function preview(image: PixelData): Promise<Blob> {
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前运行环境不支持合成预览");
    context.putImageData(new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0);
    return canvas.convertToBlob({ type: "image/png" });
}

const progress = (completed: number, total: number) => self.postMessage({ type: "progress", completed, total });

self.onmessage = async (event: MessageEvent<{ document: ImageLayersDocument; kind: ImageLayersExportKind }>) => {
    try {
        const { document, kind } = event.data;
        const result = kind === "archive" ? await archiveImageLayers(document)
            : kind === "preview" ? await compositeImageLayers(document, decode, preview, progress)
            : await encodeImageLayers(document, decode, preview, progress);
        self.postMessage({ type: "result", result });
    } catch (error) { self.postMessage({ type: "error", error: getErrorMessage(error, "图层导出失败") }); }
};
