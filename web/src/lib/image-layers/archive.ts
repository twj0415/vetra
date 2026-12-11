import { strToU8, zipSync } from "fflate";
import { validateImageLayersDocument, type ImageLayersDocument } from "./document";

export async function archiveImageLayers(document: ImageLayersDocument) {
    validateImageLayersDocument(document);
    const files: Record<string, Uint8Array> = {};
    const layers = [];
    for (const [index, layer] of document.layers.entries()) {
        const mimeType = layer.mimeType || layer.image.type || "image/png";
        const file = `layers/${String(index + 1).padStart(2, "0")}.${mimeType === "image/jpeg" ? "jpg" : "png"}`;
        files[file] = new Uint8Array(await layer.image.arrayBuffer());
        const { image: _image, ...metadata } = layer;
        layers.push({ ...metadata, file });
    }
    files["manifest.json"] = strToU8(JSON.stringify({ version: 1, width: document.width, height: document.height, layerOrder: "bottom-to-top", layers }, null, 2));
    // PNG 本身已压缩，ZIP 使用 store，避免低配设备重复压缩。
    const bytes = zipSync(files, { level: 0 });
    return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/zip" });
}
