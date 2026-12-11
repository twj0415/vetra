import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import type {} from "./fixtures/canvas-image-raster-harness";

let browser: Browser;
let page: Page;
beforeAll(async () => {
    const bundle = await Bun.build({
        entrypoints: [resolve(import.meta.dir, "fixtures/canvas-image-raster-harness.ts")],
        target: "browser",
        format: "iife",
        plugins: [{ name: "resolve-source-alias", setup(builder) {
            builder.onResolve({ filter: /^@\// }, args => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
        } }],
    });
    if (!bundle.success) throw new AggregateError(bundle.logs, "图片处理测试入口构建失败");
    const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ headless: true, executablePath });
    page = await browser.newPage();
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.addScriptTag({ content: await bundle.outputs[0].text() });
}, 30_000);
afterAll(async () => { await browser?.close(); });

test("real browser crop returns the selected source pixels and preserves the original", async () => {
    const result = await page.evaluate(async () => {
        const source = document.createElement("canvas"); source.width = 5; source.height = 3;
        const draw = source.getContext("2d")!;
        draw.fillStyle = "red"; draw.fillRect(0, 0, 3, 3);
        draw.fillStyle = "blue"; draw.fillRect(3, 0, 2, 3);
        const original = source.toDataURL();
        const cropped = await window.__raster.cropDataUrl(original, { x: 0.6, y: 0, width: 0.4, height: 1 });
        const bitmap = await createImageBitmap(await (await fetch(cropped)).blob());
        const output = document.createElement("canvas"); output.width = bitmap.width; output.height = bitmap.height;
        output.getContext("2d")!.drawImage(bitmap, 0, 0);
        const pixels = Array.from(output.getContext("2d")!.getImageData(0, 0, 2, 3).data);
        bitmap.close();
        return { width: output.width, height: output.height, pixels, sourceUnchanged: source.toDataURL() === original };
    });
    expect(result).toEqual({ width: 2, height: 3, pixels: Array.from({ length: 6 }, () => [0, 0, 255, 255]).flat(), sourceUnchanged: true });
});

test("odd-size image tiles reconstruct every pixel without gaps or overlaps", async () => {
    const result = await page.evaluate(async () => {
        const source = document.createElement("canvas"); source.width = 7; source.height = 5;
        const original = source.getContext("2d")!.createImageData(7, 5);
        for (let i = 0; i < 35; i++) original.data.set([i * 7, i * 3, i, 255], i * 4);
        source.getContext("2d")!.putImageData(original, 0, 0);
        const restored = document.createElement("canvas"); restored.width = 7; restored.height = 5;
        let tiles = 0;
        for await (const piece of window.__raster.splitImageDataUrl(source.toDataURL(), { rows: 2, columns: 3 })) {
            const bitmap = await createImageBitmap(await (await fetch(piece.dataUrl)).blob());
            restored.getContext("2d")!.drawImage(bitmap, Math.floor(piece.column * 7 / 3), Math.floor(piece.row * 5 / 2));
            bitmap.close(); tiles++;
        }
        return { tiles, pixels: Array.from(restored.getContext("2d")!.getImageData(0, 0, 7, 5).data), original: Array.from(original.data) };
    });
    expect(result.tiles).toBe(6);
    expect(result.pixels).toEqual(result.original);
});

test("all interpolation modes create a valid PNG at the requested dimensions", async () => {
    const dimensions = await page.evaluate(async () => {
        const source = document.createElement("canvas"); source.width = 5; source.height = 3;
        source.getContext("2d")!.fillRect(0, 0, 5, 3);
        const dimensions: number[][] = [];
        for (const algorithm of ["nearest", "bilinear", "high"] as const) {
            const output = await window.__raster.upscaleDataUrl(source.toDataURL(), { algorithm, targetLongEdge: 40 });
            const bitmap = await createImageBitmap(await (await fetch(output)).blob());
            dimensions.push([bitmap.width, bitmap.height]); bitmap.close();
        }
        return dimensions;
    });
    expect(dimensions).toEqual([[40, 24], [40, 24], [40, 24]]);
});

test("broken image and unavailable drawing contexts reject instead of returning originals or blanks", async () => {
    const failures = await page.evaluate(async () => {
        const failures: string[] = [];
        try { await window.__raster.cropDataUrl("data:image/png;base64,AAAA"); }
        catch (error) { failures.push((error as Error).message); }
        const source = document.createElement("canvas"); source.width = 4; source.height = 4;
        const data = source.toDataURL();
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = (() => null) as typeof getContext;
        try {
            for (const operation of [() => window.__raster.cropDataUrl(data), () => window.__raster.upscaleDataUrl(data, { algorithm: "high", targetLongEdge: 32 }), () => window.__raster.splitDataUrl(data, { rows: 2, columns: 2 })]) {
                try { await operation(); failures.push("unexpected success"); }
                catch (error) { failures.push((error as Error).message); }
            }
        } finally { HTMLCanvasElement.prototype.getContext = getContext; }
        return failures;
    });
    expect(failures[0]).toContain("图片加载失败");
    expect(failures.slice(1)).toEqual(Array(3).fill("浏览器无法创建图片处理画布"));
});

test("PNG export failure and cancellation between tiles stop processing", async () => {
    const result = await page.evaluate(async () => {
        const source = document.createElement("canvas"); source.width = 4; source.height = 4;
        const data = source.toDataURL();
        const encode = HTMLCanvasElement.prototype.toDataURL;
        HTMLCanvasElement.prototype.toDataURL = () => "data:,";
        let encoding = "";
        try { await window.__raster.cropDataUrl(data); }
        catch (error) { encoding = (error as Error).message; }
        finally { HTMLCanvasElement.prototype.toDataURL = encode; }
        const controller = new AbortController();
        const tiles = window.__raster.splitImageDataUrl(data, { rows: 2, columns: 2 }, controller.signal);
        await tiles.next(); controller.abort();
        let cancelled = "";
        try { await tiles.next(); } catch (error) { cancelled = (error as Error).name; }
        return { encoding, cancelled };
    });
    expect(result.encoding).toContain("图片导出失败");
    expect(result.cancelled).toBe("AbortError");
});
