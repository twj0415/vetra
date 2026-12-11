import { afterEach, expect, spyOn, test } from "bun:test";
import { loadRasterImage, prepareRasterSource } from "../src/lib/image-raster";

const originalImage = globalThis.Image;
const originalFetch = globalThis.fetch;
let latest: FakeImage;
class FakeImage {
    naturalWidth = 10;
    naturalHeight = 8;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    crossOrigin = "";
    src = "";
    constructor() { latest = this; }
    removeAttribute() { this.src = ""; }
}
afterEach(() => { globalThis.Image = originalImage; globalThis.fetch = originalFetch; });
function installImage() { globalThis.Image = FakeImage as unknown as typeof Image; }

test("broken images reject and clear handlers rather than waiting forever", async () => {
    installImage();
    const pending = loadRasterImage("broken.png");
    latest.onerror!();
    await expect(pending).rejects.toThrow("图片加载失败");
    expect(latest.onload).toBeNull();
    expect(latest.onerror).toBeNull();
    expect(latest.src).toBe("");
});

test("zero-size decoded images fail explicitly", async () => {
    installImage();
    const pending = loadRasterImage("empty.png");
    latest.naturalWidth = 0;
    latest.onload!();
    await expect(pending).rejects.toThrow("图片尺寸无效");
});

test("decode abort settles immediately and removes the abort listener", async () => {
    installImage();
    const controller = new AbortController();
    const remove = spyOn(controller.signal, "removeEventListener");
    try {
        const pending = loadRasterImage("slow.png", controller.signal);
        controller.abort();
        await expect(pending).rejects.toMatchObject({ name: "AbortError" });
        expect(remove).toHaveBeenCalled();
        expect(latest.onload).toBeNull();
    } finally { remove.mockRestore(); }
});

test("decode timeout rejects and cleans up", async () => {
    installImage();
    let expire!: () => void;
    const timer = spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void) => { expire = callback; return 0; }) as typeof setTimeout);
    try {
        const pending = loadRasterImage("never.png");
        expire();
        await expect(pending).rejects.toThrow("图片读取超时");
        expect(latest.onerror).toBeNull();
    } finally { timer.mockRestore(); }
});

test("cached image bytes use a temporary object URL that is released", async () => {
    const prepared = await prepareRasterSource("/image", async () => new Blob(["bytes"], { type: "image/png" }));
    expect(await (await fetch(prepared.url)).text()).toBe("bytes");
    prepared.release();
    await expect(fetch(prepared.url)).rejects.toThrow();
});

test("resource read failure never falls back to fetching a display URL", async () => {
    let requests = 0;
    globalThis.fetch = (async () => { requests++; return new Response("unsafe"); }) as typeof fetch;
    await expect(prepareRasterSource("/image", async () => { throw new Error("resource denied"); })).rejects.toThrow("resource denied");
    expect(requests).toBe(0);
});

test("HTTP failure, empty bytes and cancelled reads stop before decoding", async () => {
    globalThis.fetch = (async () => new Response("forbidden", { status: 403 })) as typeof fetch;
    await expect(prepareRasterSource("/image")).rejects.toThrow("403");
    await expect(prepareRasterSource("/image", async () => new Blob())).rejects.toThrow("原图文件为空");
    const controller = new AbortController();
    const pending = prepareRasterSource("/image", () => new Promise(() => {}), controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
});
