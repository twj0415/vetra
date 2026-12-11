import { expect, test } from "bun:test";
import { readPsd, initializeCanvas } from "ag-psd";
import { imageLayersDocumentFromPngs, readImageDimensions, readPngDimensions, validateImageLayersDocument } from "../src/lib/image-layers/document";
import { compositeLayer, encodeImageLayers } from "../src/lib/image-layers/encode";
import { rgbaPng } from "./fixtures/image-layers-png";
import { imageLayersDocumentFromResult, imageLayersModelConfig } from "../src/services/image-layers/provider";
import { defaultConfig, encodeChannelModel, type AiConfig } from "../src/stores/use-config-store";
import { imageLayersWorkFromDocument, loadImageLayersWork, parseImageLayersWork } from "../src/lib/image-layers/work";
import { canvasAssetHandoffPayloads } from "../src/lib/canvas/canvas-asset-handoff";

initializeCanvas(() => { throw new Error("测试不应依赖 Canvas"); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) } as ImageData));
const file = (name: string, rgba: number[], width = 2, height = 1) => new File([rgbaPng(width, height, rgba)], name, { type: "image/png" });
const jpegHeader = (width: number, height: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 7, 8, height >> 8, height & 0xff, width >> 8, width & 0xff]);

function layeredConfig(): AiConfig {
    const channel = {
        id: "302", name: "302", baseUrl: "https://api.302.ai", apiKey: "secret", apiFormat: "openai" as const,
        interfaceType: "302-qwen-image-layered", models: ["qwen-image-layered"], modelProfiles: [{ model: "qwen-image-layered", capability: "image" as const, protocol: "302-qwen-image-layered", capabilityConfig: { version: 1, image: { layerDecomposition: true, references: { promptMaxChars: 32000, maxImages: 1, maxImageBytes: 30 * 1024 * 1024, maskSupported: false }, size: { parameter: "none" as const, values: [], default: "auto", allowCustom: false }, quality: { supported: false, values: [], default: "auto" }, transparentBackground: { supported: false, default: false }, responseFormat: { supported: false }, outputFormat: { supported: false }, maxOutputs: 1 } } }],
    };
    return { ...defaultConfig, channels: [channel], model: encodeChannelModel("302", "qwen-image-layered"), imageModel: encodeChannelModel("302", "qwen-image-layered") };
}

test("同尺寸 PNG 导入明确保留底至顶顺序并拒绝无效输入", async () => {
    const document = await imageLayersDocumentFromPngs([file("底层.png", [255, 0, 0, 255]), file("顶层.png", [0, 0, 255, 128])]);
    expect(document.layers.map(layer => layer.name)).toEqual(["底层", "顶层"]);
    expect(readPngDimensions(new Uint8Array(await document.layers[0].image.arrayBuffer()))).toEqual({ width: 2, height: 1 });
    await expect(imageLayersDocumentFromPngs([file("单层.png", [1, 2, 3, 255])])).rejects.toThrow("2～17");
    await expect(imageLayersDocumentFromPngs([file("a.png", [1, 2, 3, 255]), file("b.png", [1, 2, 3, 255], 3)])).rejects.toThrow("尺寸不一致");
    expect(() => validateImageLayersDocument({ ...document, width: 4096, height: 4096 })).toThrow();
    expect(() => validateImageLayersDocument({ ...document, layers: [document.layers[0], document.layers[0]] })).toThrow("重复");
    const controller = new AbortController(); controller.abort();
    await expect(imageLayersDocumentFromPngs([file("a.png", [1, 2, 3, 255]), file("b.png", [1, 2, 3, 255])], controller.signal)).rejects.toThrow();
});

test("拆层模型结果只接收独立 RGBA PNG 资源并复用图层导入校验", async () => {
    const blobs = new Map([["resource:a", new Blob([rgbaPng(2, 1, [255, 0, 0, 255])], { type: "image/png" })], ["resource:b", new Blob([rgbaPng(2, 1, [0, 0, 255, 128])], { type: "image/png" })]]);
    const document = await imageLayersDocumentFromResult([{ storageKey: "resource:a" }, { storageKey: "resource:b" }], async key => blobs.get(key) || null, new AbortController().signal);
    expect(document.layers.map(layer => layer.name)).toEqual(["图层 1", "图层 2"]);
    expect(document.layers.map(layer => layer.storageKey)).toEqual(["resource:a", "resource:b"]);
    expect(imageLayersModelConfig(layeredConfig(), "302::qwen-image-layered").model).toBe("302::qwen-image-layered");
    await expect(imageLayersDocumentFromResult([{ storageKey: "https://upstream/layer.png" }, { storageKey: "resource:b" }], async key => blobs.get(key) || null, new AbortController().signal)).rejects.toThrow("独立本地资源");
});

test("Seedream JPEG 底图与带 bbox 的裁切 PNG 能还原为可编辑 PSD 图层", async () => {
    expect(readImageDimensions(jpegHeader(3, 1), "image/jpeg")).toEqual({ width: 3, height: 1 });
    const blobs = new Map([
        ["resource:base", new Blob([jpegHeader(3, 1)], { type: "image/jpeg" })],
        ["resource:crop", new Blob([rgbaPng(1, 1, [0, 0, 255, 255])], { type: "image/png" })],
    ]);
    const document = await imageLayersDocumentFromResult([
        { storageKey: "resource:base", imageIndex: 0, z_index: 0, name: "底图", mimeType: "image/jpeg" },
        { storageKey: "resource:crop", imageIndex: 1, z_index: 1, name: "前景", description: "主体裁切", size: "2K", output_format: "png", bounding_box: { absolute: [1, 0, 3, 1] } },
    ], async key => blobs.get(key) || null, new AbortController().signal);
    expect(document.width).toBe(3);
    expect(document.layers.map(layer => layer.name)).toEqual(["底图", "前景"]);
    expect(document.layers[0].isBase).toBe(true);
    expect(document.layers[0].mimeType).toBe("image/jpeg");
    expect(document.layers[1]).toMatchObject({ left: 1, top: 0, imageWidth: 1, imageHeight: 1, renderWidth: 2, renderHeight: 1, zIndex: 1, description: "主体裁切", modelSize: "2K", outputFormat: "png" });

    document.layers.forEach((layer, index) => { layer.storageKey = `resource:${index ? "crop" : "base"}`; });
    const work = imageLayersWorkFromDocument(document, "source");
    const restored = await loadImageLayersWork(work, async key => blobs.get(key) || null, new AbortController().signal);
    expect(restored.layers[1]).toMatchObject({ left: 1, renderWidth: 2, imageWidth: 1, zIndex: 1 });

    const decoded = async (blob: Blob) => blob.type === "image/jpeg"
        ? { width: 3, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]) }
        : { width: 1, height: 1, data: new Uint8ClampedArray([0, 0, 255, 255]) };
    const exported = await encodeImageLayers(document, decoded, async () => new Blob([rgbaPng(3, 1, [0, 0, 0, 0])], { type: "image/png" }));
    const psd = readPsd(await exported.psd.arrayBuffer(), { useImageData: true });
    expect(psd.children?.[1].left).toBe(1);
    expect(psd.children?.[1].imageData).toMatchObject({ width: 2, height: 1 });
    expect(Array.from(psd.imageData!.data)).toEqual([255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255]);
});

test("真实 PSD 读回保留中文名、层序、显隐和透明度，预览不混入隐藏层", async () => {
    const document = await imageLayersDocumentFromPngs([file("红色底层.png", [255, 0, 0, 255]), file("半透明蓝.png", [0, 0, 255, 128]), file("隐藏绿色.png", [0, 255, 0, 255])]);
    document.layers[1].opacity = 0.5; document.layers[2].visible = false;
    const pixels = [[255, 0, 0, 255], [0, 0, 255, 128], [0, 255, 0, 255]];
    let decoded = 0, composite: number[] = [];
    const result = await encodeImageLayers(document, async () => { const pixel = pixels[decoded++]; return { width: 2, height: 1, data: new Uint8ClampedArray([...pixel, ...pixel]) }; }, async image => { composite = Array.from(image.data); return new Blob([rgbaPng(2, 1, composite.slice(0, 4))], { type: "image/png" }); });
    const psd = readPsd(await result.psd.arrayBuffer(), { useImageData: true });
    expect(psd.children?.map(layer => layer.name)).toEqual(["红色底层", "半透明蓝", "隐藏绿色"]);
    expect(psd.children?.[2].hidden).toBe(true);
    expect(psd.children?.[1].opacity).toBeCloseTo(0.5, 2);
    expect(Array.from(psd.children![1].imageData!.data)).toEqual([0, 0, 255, 128, 0, 0, 255, 128]);
    const readBackComposite = new Uint8ClampedArray(8);
    for (const layer of psd.children ?? []) {
        if (!layer.hidden && layer.imageData) compositeLayer(readBackComposite, layer.imageData.data, layer.opacity ?? 1);
    }
    expect(Array.from(readBackComposite)).toEqual(composite);
    expect(composite).toEqual([191, 0, 64, 255, 191, 0, 64, 255]);
    expect(Array.from(psd.imageData!.data)).toEqual(composite);
    expect(decoded).toBe(3);
});

test("解码前拒绝伪造画布尺寸，避免绕过内存预算", async () => {
    const document = await imageLayersDocumentFromPngs([file("a.png", [1, 2, 3, 255]), file("b.png", [1, 2, 3, 255])]);
    document.layers[1].image = file("bad.png", [1, 2, 3, 255], 3);
    let decoded = 0;
    await expect(encodeImageLayers(document, async () => { decoded++; return { width: 2, height: 1, data: new Uint8ClampedArray(8) }; }, async () => new Blob())).rejects.toThrow("文件尺寸与记录不一致");
    expect(decoded).toBe(1);
});

test("偏移合成正确裁切，PSD 读回保留位置、锁定与隐藏", async () => {
    const document = await imageLayersDocumentFromPngs([file("底层.png", [255, 0, 0, 255]), file("顶层.png", [0, 0, 255, 255])]);
    document.layers[1].left = -1; document.layers[1].locked = true;
    let index = 0;
    const result = await encodeImageLayers(document, async () => ({ width: 2, height: 1, data: new Uint8ClampedArray(index++ ? [0, 0, 255, 255, 0, 0, 255, 255] : [255, 0, 0, 255, 255, 0, 0, 255]) }), async image => {
        expect(Array.from(image.data)).toEqual([0, 0, 255, 255, 255, 0, 0, 255]);
        return new Blob([rgbaPng(2, 1, [0, 0, 255, 255])], { type: "image/png" });
    });
    const psd = readPsd(await result.psd.arrayBuffer(), { useImageData: true });
    expect(psd.children?.[1].left).toBe(-1);
    expect(psd.children?.[1].protected?.position).toBe(true);
    const target = new Uint8ClampedArray(16);
    compositeLayer(target, new Uint8ClampedArray(Array(4).fill([0, 255, 0, 255]).flat()), 1, 2, 2, 1, 1);
    expect(Array.from(target)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 255]);
});

test("分层作品只持久化资源与编辑属性，恢复校验尺寸并保留画布交接", async () => {
    const document = await imageLayersDocumentFromPngs([file("底.png", [255, 0, 0, 255]), file("顶.png", [0, 0, 255, 128])]);
    document.taskId = "task-a"; document.model = "model-a";
    document.layers.forEach((layer, i) => { layer.storageKey = "resource:layer-" + i; });
    document.layers[1].left = 1; document.layers[1].visible = false; document.layers[1].locked = true;
    const work = imageLayersWorkFromDocument(document, "original");
    expect(JSON.stringify(work)).not.toContain('"image":');
    const restored = await loadImageLayersWork(JSON.parse(JSON.stringify(work)), async key => document.layers.find(layer => layer.storageKey === key)?.image || null, new AbortController().signal);
    expect(restored.layers[1].left).toBe(1); expect(restored.layers[1].locked).toBe(true); expect(restored.taskId).toBe("task-a");
    expect(() => parseImageLayersWork({ ...work, width: 100000 })).toThrow("尺寸");
    await expect(loadImageLayersWork(work, async () => file("bad.png", [1, 2, 3, 255], 3), new AbortController().signal)).rejects.toThrow("尺寸");
    const asset = { id: "work-asset", kind: "image" as const, title: "作品", coverUrl: "", tags: [], createdAt: "", updatedAt: "", data: { dataUrl: "", storageKey: "resource:composite", width: 2, height: 1, bytes: 100, mimeType: "image/png" }, metadata: { imageLayersWork: work } };
    const payload = canvasAssetHandoffPayloads([asset], [asset.id]).payloads[0];
    expect(payload.kind === "image" && payload.imageLayersWork).toEqual(work);
});
