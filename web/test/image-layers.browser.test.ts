import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "vite";
import { chromium, type Browser, type Page } from "playwright";
import { readPsd, initializeCanvas } from "ag-psd";
import { unzipSync, strFromU8 } from "fflate";
import { rgbaPng } from "./fixtures/image-layers-png";

setDefaultTimeout(60_000);
initializeCanvas(() => { throw new Error("Canvas 不应被调用"); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) } as ImageData));
let browser: Browser, server: ReturnType<typeof Bun.serve>;
let rejectUpload = false, uploads: Uint8Array[] = [];
let taskSequence = 0;
const outputDir = resolve(import.meta.dir, "../../.local/cache/image-layers-evidence");

beforeAll(async () => {
    const result = await build({ configFile: false, root: resolve(import.meta.dir, ".."), logLevel: "error", resolve: { alias: { "@": resolve(import.meta.dir, "../src") } }, define: { "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"', "import.meta.env.VITE_CANVAS_BACKEND_URL": '"/api"' }, build: { write: false, minify: false, rollupOptions: { input: resolve(import.meta.dir, "fixtures/image-layers-harness.tsx") } } });
    if (Array.isArray(result) || !("output" in result)) throw new Error("缺少测试构建");
    const assets = new Map(result.output.map(item => ["/" + item.fileName, item.type === "chunk" ? item.code : item.source]));
    const entry = result.output.find(item => item.type === "chunk" && item.isEntry)!;
    const css = result.output.filter(item => item.type === "asset" && item.fileName.endsWith(".css")).map(item => `<link rel="stylesheet" href="/${item.fileName}">`).join("");
    server = Bun.serve({ port: 0, async fetch(request) {
        const path = new URL(request.url).pathname;
        if (assets.has(path)) return new Response(assets.get(path), { headers: { "content-type": path.endsWith(".css") ? "text/css" : "text/javascript" } });
        if (path === "/evidence.psd" && request.method === "POST") { await Bun.write(resolve(outputDir, "five-layers.psd"), await request.arrayBuffer()); return new Response("ok"); }
        if (path === "/api/resources/original/file") return new Response(rgbaPng(64, 48, [255, 220, 180, 255]), { headers: { "content-type": "image/png" } });
        if (path === "/api/resources/original" && request.method === "GET") return Response.json({ code: 0, data: { resource: { id: "original", status: "ready", kind: "image", mimeType: "image/png", size: 1024, publicUrl: "" } }, msg: "ok" });
        if (path === "/api/tasks" && request.method === "POST") {
            const id = taskSequence++ === 0 ? "layer-task" : `layer-task-${taskSequence}`;
            return Response.json({ code: 0, data: { id, clientOperationId: `layer-operation-${taskSequence}`, status: "queued", type: "canvas_image", projectId: "fixture-project", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), attempts: 1 }, msg: "ok" });
        }
        if (/^\/api\/tasks\/layer-task(?:-\d+)?$/.test(path) && request.method === "GET") {
            const id = path.split("/").at(-1)!;
            return Response.json({ code: 0, data: { id, clientOperationId: `layer-operation-${id === "layer-task" ? 1 : id.slice("layer-task-".length)}`, status: "succeeded", type: "canvas_image", projectId: "fixture-project", resultJson: JSON.stringify({ mode: "image", images: [{ storageKey: "resource:layer-a", mimeType: "image/png" }, { storageKey: "resource:layer-b", mimeType: "image/png" }] }), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), attempts: 1 }, msg: "ok" });
        }
        if (path === "/api/resources/layer-a/file") return new Response(rgbaPng(64, 48, [255, 0, 0, 255]), { headers: { "content-type": "image/png" } });
        if (path === "/api/resources/layer-b/file") return new Response(rgbaPng(64, 48, [0, 0, 255, 128]), { headers: { "content-type": "image/png" } });
        if (path === "/api/resources" && request.method === "POST") {
            if (rejectUpload) return Response.json({ code: 500, msg: "资源保存失败" }, { status: 500 });
            const form = await request.formData();
            if (form.get("kind") !== "file") return new Response("错误资源类型", { status: 400 });
            const file = form.get("file") as File; uploads.push(new Uint8Array(await file.arrayBuffer()));
            return Response.json({ code: 0, data: { resource: { id: `psd-${uploads.length}`, status: "ready", kind: "file", provider: "local", mimeType: file.type } }, msg: "ok" });
        }
        if (path.startsWith("/api/resources/psd-") && path.endsWith("/file")) return new Response(uploads.at(-1), { headers: { "content-type": "image/vnd.adobe.photoshop" } });
        if (path.startsWith("/api/")) return Response.json({ code: 404, msg: "测试未定义的接口" }, { status: 404 });
        return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${css}<div id="root"></div><script type="module" src="/${entry.fileName}"></script></html>`, { headers: { "content-type": "text/html" } });
    } });
    browser = await chromium.launch({ headless: true, executablePath: [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe"].find((path): path is string => Boolean(path && existsSync(path))) });
    mkdirSync(outputDir, { recursive: true });
});
afterAll(async () => { await browser?.close(); server?.stop(); });

beforeEach(() => { taskSequence = 0; rejectUpload = false; uploads = []; });

async function open(page: Page, query = "") {
    await page.goto(`${server.url}${query}`);
    await page.getByRole("button", { name: "更多", exact: true }).click();
    await page.getByRole("button", { name: "图片分层", exact: true }).click();
    await page.getByRole("dialog").waitFor();
    await page.locator(".creation-file-menu").waitFor({ state: "hidden" });
}

for (const reducedMotion of ["reduce", "no-preference"] as const) test(`火山 Seedream Pro 与 Qwen 显示为拆层选项，Flash 不显示（${reducedMotion}）`, async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion });
    try {
        await page.goto(`${server.url}?auto&extract&model-picker&dark`);
        await page.getByRole("dialog").waitFor();
        const selector = page.getByRole("combobox", { name: "拆层模型", exact: true });
        expect(await selector.isDisabled()).toBe(false);
        await selector.click();
        const popup = page.locator(".ant-select-dropdown:visible");
        await popup.waitFor();
        const popupBounds = (await popup.boundingBox())!;
        expect(popupBounds.x).toBeGreaterThanOrEqual(0);
        expect(popupBounds.y).toBeGreaterThanOrEqual(0);
        expect(await popup.getByText("doubao-seedream-5-0-flash-260915（火山）", { exact: true }).count()).toBe(0);
        await popup.getByText("doubao-seedream-5-0-pro-260628（火山）", { exact: true }).click();
        expect(await selector.getAttribute("aria-expanded")).toBe("false");
        await page.getByText("Seedream 按 1.5K 输出 PNG，图层数由模型决定；底图和每个图层各按一张计费，在拆层提示词中写明要拆的元素可减少张数。", { exact: true }).waitFor();
        await selector.click();
        await popup.getByText("qwen-image-layered（302）", { exact: true }).click();
        expect(await page.getByText("Seedream 按 1.5K 输出 PNG，图层数由模型决定；底图和每个图层各按一张计费，在拆层提示词中写明要拆的元素可减少张数。", { exact: true }).count()).toBe(0);
    } finally { await page.screenshot({ path: resolve(outputDir, `model-picker-${reducedMotion}.png`), fullPage: true }); await page.close(); }
});

test("单张原图拆层成功后可切换模型并再次拆层", async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    const submitted: any[] = [];
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/tasks" && request.method() === "POST") submitted.push(request.postDataJSON()); });
    await page.goto(`${server.url}?auto&extract&model-picker`);
    await page.getByRole("dialog").waitFor();
    expect(await page.locator(".image-layers-steps").count()).toBe(0);
    expect(await page.getByRole("button", { name: "保存并下载 PSD" }).count()).toBe(0);
    expect(await page.getByRole("button", { name: "生成 PSD 与预览", exact: true }).count()).toBe(0);
    expect((await page.locator(".image-layers-preview-frame").boundingBox())!.height).toBeLessThanOrEqual(320);
    expect(await page.getByLabel("拆层模型", { exact: true }).isVisible()).toBe(true);
    const selector = page.getByRole("combobox", { name: "拆层模型", exact: true });
    await selector.click();
    await page.locator(".ant-select-dropdown:visible").getByText("doubao-seedream-5-0-pro-260628（火山）", { exact: true }).click();
    expect(await page.getByLabel("拆层提示词", { exact: true }).isVisible()).toBe(false);
    expect(await page.locator(".image-layers-dialog .app-dialog-footer .ant-btn-primary").count()).toBe(1);
    expect(await page.locator('input[type="file"]').count()).toBe(0);
    await page.screenshot({ path: resolve(outputDir, "settings-initial-light.png"), fullPage: true, animations: "disabled" });
    await page.locator(".image-layers-advanced > summary").click();
    await page.getByLabel("拆层提示词", { exact: true }).fill("  将人物、文字和背景分别拆层，保留边缘细节。  ");
    await page.getByRole("button", { name: "自动拆层", exact: true }).click();
    await page.getByRole("button", { name: "开始拆层", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "图层已取回" }).waitFor({ timeout: 15_000 });
    expect(submitted.length).toBe(1);
    expect(submitted[0].model).toContain("doubao-seedream-5-0-pro-260628");
    expect(submitted[0].input.prompt).toBe("将人物、文字和背景分别拆层，保留边缘细节。");
    expect(submitted[0].input.referenceImages).toHaveLength(1);
    expect(submitted[0].input.referenceImages[0].storageKey).toBe("resource:original");
    expect(await page.getByLabel("拆层提示词", { exact: true }).isDisabled()).toBe(false);
    expect(await selector.isDisabled()).toBe(false);
    expect(await page.getByRole("region", { name: "图层列表" }).count()).toBe(1);
    expect(await page.locator('input[aria-label="图层 1 名称"]').inputValue()).toBe("图层 1");
    expect(await page.locator('input[aria-label="图层 2 名称"]').inputValue()).toBe("图层 2");
    expect(await page.locator(".image-layers-source").evaluate(element => (element as HTMLDetailsElement).open)).toBe(true);
    expect(await page.getByRole("button", { name: "移动图层", exact: true }).count()).toBe(0);
    expect(await page.getByRole("checkbox").count()).toBe(0);
    expect(await page.locator(".image-layers-dialog .app-dialog-footer").getByRole("button").count()).toBe(3);
    expect(await page.getByRole("button", { name: "导出 PSD", exact: true }).isEnabled()).toBe(true);
    await page.getByRole("img", { name: "图层合成预览，选择图层后可拖动", exact: true }).waitFor();
    await selector.click();
    await page.locator(".ant-select-dropdown:visible").getByText("qwen-image-layered（302）", { exact: true }).click();
    await page.getByRole("button", { name: "再次拆层", exact: true }).click();
    await page.getByRole("button", { name: "再次拆层", exact: true }).last().click();
    await page.getByRole("status").filter({ hasText: "图层已取回" }).waitFor();
    expect(submitted.length).toBe(2);
    expect(submitted[1].model).toContain("qwen-image-layered");
    await page.locator(".image-layers-dialog .app-dialog-body").evaluate(element => { element.scrollTop = 0; });
    await page.screenshot({ path: resolve(outputDir, "auto-desktop-final.png"), fullPage: true, animations: "disabled" });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.getByRole("dialog").evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.getByRole("region", { name: "图层列表" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(outputDir, "auto-mobile-layers-final.png"), fullPage: true, animations: "disabled" });
    expect(errors).toEqual([]);
    await page.close();
});

const layerFiles = [
    { name: "红色底层.png", mimeType: "image/png", buffer: Buffer.from(rgbaPng(64, 48, [255, 0, 0, 255])) },
    { name: "蓝色半透明.png", mimeType: "image/png", buffer: Buffer.from(rgbaPng(64, 48, [0, 0, 255, 128])) },
];

test("分层编辑器恢复旧成功回执后可继续编辑并重新拆层", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    let submissions = 0;
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/tasks" && request.method() === "POST") submissions++; });
    await open(page, "?auto");
    await page.getByRole("button", { name: "自动拆层", exact: true }).click();
    await page.getByRole("button", { name: "开始拆层", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "图层已取回" }).waitFor();
    await page.getByRole("button", { name: "图层设置 图层 2", exact: true }).click();
    const x = page.getByRole("spinbutton", { name: "图层 2 X 坐标", exact: true });
    await x.fill("8"); await x.press("Tab");
    await page.getByRole("checkbox", { name: "锁定位置", exact: true }).check();
    expect(await x.isDisabled()).toBe(true);
    await page.keyboard.press("Escape");
    const preview = page.getByRole("img", { name: "图层合成预览，选择图层后可拖动", exact: true });
    await preview.focus(); await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+Shift+z");
    await page.getByRole("button", { name: "图层设置 图层 2", exact: true }).click();
    expect(await x.inputValue()).toBe("8");
    await page.getByRole("checkbox", { name: "锁定位置", exact: true }).uncheck(); await page.keyboard.press("Escape");
    const previewBounds = (await preview.boundingBox())!;
    const dragStart = { x: previewBounds.x + previewBounds.width / 2, y: previewBounds.y + previewBounds.height / 2 };
    await page.mouse.move(dragStart.x, dragStart.y); await page.mouse.down();
    await page.mouse.move(dragStart.x + previewBounds.width * 4 / 64, dragStart.y + previewBounds.width * 3 / 64, { steps: 6 });
    await page.mouse.up();
    await page.getByRole("button", { name: "图层设置 图层 2", exact: true }).click();
    expect(await x.inputValue()).toBe("12");
    expect(await page.getByRole("spinbutton", { name: "图层 2 Y 坐标", exact: true }).inputValue()).toBe("3");
    await page.keyboard.press("Escape"); await preview.press("Control+z");
    await preview.focus(); await page.keyboard.press("ArrowRight");
    await page.getByRole("button", { name: "撤销", exact: true }).click({ timeout: 3000 });
    await page.getByRole("button", { name: "重做", exact: true }).click();
    await page.getByRole("button", { name: "保存作品", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "分层作品已保存到当前工作区" }).waitFor();
    await page.screenshot({ path: resolve(outputDir, "layer-editor-light.png"), fullPage: true, animations: "disabled" });
    await page.getByRole("button", { name: "关闭", exact: true }).last().click();
    await page.evaluate(async () => {
        const api = (window as any).imageLayersFixture;
        const storage = api.localForageStorageForScope(api.captureUserScope().userScope);
        const work = JSON.parse(await storage.getItem("image-layers-work:original"));
        await storage.setItem("image-layers-job:original", JSON.stringify({ version: 1, sourceResourceId: "original", model: work.model, operationId: "old-operation", taskId: work.taskId }));
    });
    await page.getByRole("button", { name: "更多", exact: true }).click();
    await page.getByRole("button", { name: "图片分层", exact: true }).click();
    await page.getByRole("region", { name: "图层列表" }).waitFor();
    await page.getByRole("button", { name: "图层设置 图层 2", exact: true }).click();
    expect(await x.inputValue()).toBe("9"); await page.keyboard.press("Escape");
    await page.waitForFunction(async () => {
        const api = (window as any).imageLayersFixture;
        return (await api.localForageStorageForScope(api.captureUserScope().userScope).getItem("image-layers-job:original")) === null;
    }, null, { polling: 50, timeout: 5000 });
    expect(await page.getByRole("button", { name: "再次拆层", exact: true }).isEnabled()).toBe(true);
    expect(submissions).toBe(1);
    await page.getByRole("button", { name: "图层设置 图层 2", exact: true }).click();
    expect(await x.inputValue()).toBe("9"); await page.keyboard.press("Escape");
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.getByRole("dialog").evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: resolve(outputDir, "layer-editor-mobile-dark.png"), fullPage: true, animations: "disabled" });
    expect(errors).toEqual([]);
    await page.close();
});

const completedLayerTask = () => ({
    id: "layer-task", status: "succeeded", type: "canvas_image", attempts: 1,
    resultState: "READY",
    outputs: [{ outputIndex: 1, mediaType: "image", resourceId: "layer-b" }, { outputIndex: 0, mediaType: "image", resourceId: "layer-a" }],
    resultJson: JSON.stringify({ mode: "image", images: [{ url: "https://expired.example/a.png" }, { url: "https://expired.example/b.png" }] }),
});

async function startDecomposition(page: Page) {
    await page.getByRole("button", { name: "自动拆层", exact: true }).click();
    await page.getByRole("button", { name: "开始拆层", exact: true }).click();
}

async function fetchLayerFixtures(page: Page, files: typeof layerFiles) {
    await page.route("**/api/tasks/layer-task", route => route.fulfill({ json: { code: 0, data: { ...completedLayerTask(), resultJson: JSON.stringify({ mode: "image", images: files.map((_file, index) => ({ storageKey: `resource:fixture-${index}`, mimeType: "image/png" })) }), outputs: [] }, msg: "ok" } }));
    await page.route("**/api/resources/fixture-*/file?*", route => {
        const index = Number(new URL(route.request().url()).pathname.match(/fixture-(\d+)/)![1]);
        return route.fulfill({ body: files[index].buffer, contentType: "image/png" });
    });
    await startDecomposition(page);
    await page.getByRole("status").filter({ hasText: "图层已取回" }).waitFor();
    for (const [index, file] of files.entries()) await page.getByLabel(`图层 ${index + 1} 名称`, { exact: true }).fill(file.name.replace(/\.png$/, ""));
}

test("拆层成功后等待资源落盘，下载失败只取回原任务", async () => {
    const page = await browser.newPage();
    let submissions = 0, queries = 0, failDownload = true;
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/tasks" && request.method() === "POST") submissions++; });
    await page.route("**/api/tasks/layer-task", route => route.fulfill({ json: { code: 0, data: ++queries === 1 ? { ...completedLayerTask(), resultState: "MATERIALIZING", outputs: [] } : completedLayerTask(), msg: "ok" } }));
    await page.route("**/api/resources/layer-b/file?*", route => failDownload ? route.fulfill({ status: 503, body: "下载中断" }) : route.continue());
    await open(page, "?auto");
    await startDecomposition(page);
    await page.getByRole("alert").waitFor();
    expect(queries).toBeGreaterThanOrEqual(2);
    expect(submissions).toBe(1);
    failDownload = false;
    await page.getByRole("button", { name: "继续获取原任务", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "图层已取回" }).waitFor();
    expect(await page.locator(".image-layers-thumbnail").count()).toBe(2);
    expect(submissions).toBe(1);
    await page.close();
});

test("失败拆层任务重新打开后只查询原上游任务并取回图层", async () => {
    const page = await browser.newPage();
    let submissions = 0, providerQueries = 0, retries = 0, recovered = false;
    const failedTask = { ...completedLayerTask(), status: "failed", providerRequestId: "original-paid-layer-task", resultState: "NOT_AVAILABLE", outputs: [], resultJson: "", error: "查询连接中断" };
    page.on("request", request => {
        const path = new URL(request.url()).pathname;
        if (path === "/api/tasks" && request.method() === "POST") submissions++;
        if (path.endsWith("/retry")) retries++;
    });
    await page.route("**/api/tasks/layer-task", route => route.fulfill({ json: { code: 0, data: recovered ? completedLayerTask() : failedTask, msg: "ok" } }));
    await page.route("**/api/tasks/layer-task/query-provider", async route => {
        expect(route.request().method()).toBe("POST");
        recovered = ++providerQueries > 1;
        if (recovered) await new Promise(resolve => setTimeout(resolve, 4200));
        return route.fulfill({ json: { code: 0, data: { task: recovered ? completedLayerTask() : failedTask, providerStatus: recovered ? "succeeded" : "processing", recovered }, msg: "ok" } });
    });
    await open(page, "?auto");
    await startDecomposition(page);
    await page.getByRole("alert").waitFor();
    expect(providerQueries).toBe(0);
    await open(page, "?auto");
    await page.getByRole("button", { name: "继续获取原任务", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "图层已取回" }).waitFor();
    expect(await page.locator(".image-layers-thumbnail").count()).toBe(2);
    expect(providerQueries).toBe(2);
    expect(submissions).toBe(1);
    expect(retries).toBe(0);
    await page.close();
});

test("原任务查询失败或上游失败保留回执且不重复生成", async () => {
    const page = await browser.newPage();
    let submissions = 0, providerQueries = 0;
    const failedTask = { ...completedLayerTask(), status: "failed", providerRequestId: "original-paid-layer-task", resultState: "NOT_AVAILABLE", outputs: [], resultJson: "", error: "查询连接中断" };
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/tasks" && request.method() === "POST") submissions++; });
    await page.route("**/api/tasks/layer-task", route => route.fulfill({ json: { code: 0, data: failedTask, msg: "ok" } }));
    await page.route("**/api/tasks/layer-task/query-provider", route => {
        providerQueries++;
        if (providerQueries === 1) return route.fulfill({ status: 401, json: { code: 401, msg: "渠道查询权限失效" } });
        return route.fulfill({ json: { code: 0, data: { task: failedTask, providerStatus: "failed", recovered: false }, msg: "ok" } });
    });
    await open(page, "?auto");
    await startDecomposition(page);
    await page.getByRole("alert").waitFor();
    await page.getByRole("button", { name: "继续获取原任务", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "渠道查询权限失效" }).waitFor();
    await page.getByRole("button", { name: "继续获取原任务", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "原拆层任务未返回可用图层" }).waitFor();
    expect(providerQueries).toBe(2);
    expect(submissions).toBe(1);
    expect(await page.getByRole("button", { name: "继续获取原任务", exact: true }).count()).toBe(1);
    await page.close();
});

test("原任务下载可恢复时只恢复交付，不重新调用模型", async () => {
    const page = await browser.newPage();
    let submissions = 0, recoveries = 0, queries = 0;
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/tasks" && request.method() === "POST") submissions++; });
    await page.route("**/api/tasks/layer-task", route => route.fulfill({ json: { code: 0, data: ++queries < 3 ? { ...completedLayerTask(), resultState: "FAILED_RETRYABLE" } : completedLayerTask(), msg: "ok" } }));
    await page.route("**/api/tasks/layer-task/recover-delivery", route => {
        recoveries++;
        return route.fulfill({ json: { code: 0, data: { ...completedLayerTask(), resultState: "FAILED_RETRYABLE" }, msg: "ok" } });
    });
    await open(page, "?auto");
    await startDecomposition(page);
    await page.getByRole("status").filter({ hasText: "图层已取回" }).waitFor();
    expect(submissions).toBe(1);
    expect(recoveries).toBe(1);
    expect(queries).toBe(3);
    await page.close();
});

test("另一窗口清理回执后，旧窗口继续获取不会提交新任务", async () => {
    const page = await browser.newPage();
    let submissions = 0;
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/tasks" && request.method() === "POST") submissions++; });
    await open(page, "?auto");
    await page.route("**/api/resources/layer-b/file?*", route => route.fulfill({ status: 503, body: "下载中断" }));
    await startDecomposition(page);
    await page.getByRole("alert").waitFor();
    await page.evaluate(async () => {
        const api = (window as any).imageLayersFixture;
        await api.localForageStorageForScope(api.captureUserScope().userScope).removeItem("image-layers-job:original");
    });
    await page.getByRole("button", { name: "继续获取原任务", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "原任务记录已变更" }).waitFor();
    expect(submissions).toBe(1);
    await page.close();
});

test("上游提交不确定时保留原任务，确认风险后可解除关联并重新拆层", async () => {
    const page = await browser.newPage();
    const operations: string[] = [];
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/tasks" && request.method() === "POST") operations.push(request.postDataJSON().input.metadata.clientOperationId); });
    await page.route("**/api/tasks/layer-task", route => route.fulfill({ json: { code: 0, data: { ...completedLayerTask(), status: "failed", stage: "submission_unknown", errorCode: "provider_submission_unknown", error: "提交结果未知" }, msg: "ok" } }));
    await open(page, "?auto");
    await startDecomposition(page);
    await page.getByRole("alert").waitFor();
    await page.getByRole("button", { name: "重新拆层", exact: true }).click();
    await page.getByRole("button", { name: "允许重新拆层", exact: true }).click();
    const confirmation = page.getByRole("dialog").filter({ hasText: "原拆层任务尚未确认结束" });
    await confirmation.waitFor();
    await page.screenshot({ path: resolve(outputDir, "retry-risk-light.png"), fullPage: true, animations: "disabled" });
    await confirmation.getByRole("button", { name: "保留原任务", exact: true }).click();
    expect(operations).toHaveLength(1);
    expect(await page.getByRole("button", { name: "继续获取原任务", exact: true }).count()).toBe(1);
    await page.getByRole("button", { name: "重新拆层", exact: true }).click();
    await page.getByRole("button", { name: "允许重新拆层", exact: true }).click();
    await confirmation.getByRole("button", { name: "确认风险，解除关联", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "已解除原任务关联" }).waitFor();
    expect(operations).toHaveLength(1);
    expect(await page.getByRole("button", { name: "自动拆层", exact: true }).isEnabled()).toBe(true);
    await page.route("**/api/tasks/layer-task", route => route.fulfill({ json: { code: 0, data: completedLayerTask(), msg: "ok" } }));
    await startDecomposition(page);
    await page.getByRole("status").filter({ hasText: "图层已取回" }).waitFor();
    expect(operations).toHaveLength(2);
    expect(operations[0]).not.toBe(operations[1]);
    await page.close();
});

test("重新打开后直接重新拆层，以最新上游失败覆盖旧的不确定状态", async () => {
    const page = await browser.newPage();
    let submissions = 0, providerQueries = 0;
    const failedTask = { ...completedLayerTask(), status: "failed", stage: "submission_unknown", errorCode: "provider_submission_unknown", providerRequestId: "original-paid-layer-task", officialStatus: "processing", error: "提交结果未知", resultState: "NOT_AVAILABLE", outputs: [], resultJson: "" };
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/tasks" && request.method() === "POST") submissions++; });
    await page.route("**/api/tasks/layer-task", route => route.fulfill({ json: { code: 0, data: failedTask, msg: "ok" } }));
    await page.route("**/api/tasks/layer-task/query-provider", route => {
        providerQueries++;
        return route.fulfill({ json: { code: 0, data: { task: failedTask, providerStatus: "failed", recovered: false }, msg: "ok" } });
    });
    await open(page, "?auto");
    await startDecomposition(page);
    await page.getByRole("alert").waitFor();
    await open(page, "?auto");
    await page.getByRole("button", { name: "重新拆层", exact: true }).click();
    await page.getByRole("button", { name: "允许重新拆层", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "原任务已结束，可以重新拆层" }).waitFor();
    expect(providerQueries).toBe(1);
    expect(submissions).toBe(1);
    expect(await page.getByRole("dialog").filter({ hasText: "原拆层任务尚未确认结束" }).count()).toBe(0);
    expect(await page.getByRole("button", { name: "自动拆层", exact: true }).isEnabled()).toBe(true);
    await page.close();
});

test("拆层上游查询失败后可确认风险解除关联，但不能解除已变更的任务", async () => {
    const page = await browser.newPage();
    let submissions = 0, providerQueries = 0;
    const failedTask = { ...completedLayerTask(), status: "failed", providerRequestId: "original-paid-layer-task", officialStatus: "processing", resultState: "NOT_AVAILABLE", outputs: [], resultJson: "", error: "查询连接中断" };
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/tasks" && request.method() === "POST") submissions++; });
    await page.route("**/api/tasks/layer-task", route => route.fulfill({ json: { code: 0, data: failedTask, msg: "ok" } }));
    await page.route("**/api/tasks/layer-task/query-provider", route => { providerQueries++; return route.fulfill({ status: 503, json: { code: 503, msg: "查询暂时不可用" } }); });
    await open(page, "?auto");
    await startDecomposition(page);
    await page.getByRole("alert").waitFor();
    await page.getByRole("button", { name: "重新拆层", exact: true }).click();
    await page.getByRole("button", { name: "允许重新拆层", exact: true }).click();
    const confirmation = page.getByRole("dialog").filter({ hasText: "原拆层任务尚未确认结束" });
    await confirmation.waitFor();
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await confirmation.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: resolve(outputDir, "retry-risk-mobile-dark.png"), fullPage: true, animations: "disabled" });
    await page.evaluate(async () => {
        const api = (window as any).imageLayersFixture;
        const storage = api.localForageStorageForScope(api.captureUserScope().userScope);
        const receipt = JSON.parse(await storage.getItem("image-layers-job:original"));
        await storage.setItem("image-layers-job:original", JSON.stringify({ ...receipt, operationId: "another-operation" }));
    });
    await confirmation.getByRole("button", { name: "确认风险，解除关联", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "拆层任务记录已变更" }).waitFor();
    expect(await page.getByRole("button", { name: "继续获取原任务", exact: true }).count()).toBe(1);
    await page.getByRole("button", { name: "重新拆层", exact: true }).click();
    await page.getByRole("button", { name: "允许重新拆层", exact: true }).click();
    await confirmation.getByRole("button", { name: "确认风险，解除关联", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "已解除原任务关联" }).waitFor();
    expect(submissions).toBe(1);
    expect(providerQueries).toBe(2);
    await page.close();
});

test("已知运行中的拆层任务保持关联，不允许重复提交", async () => {
    const page = await browser.newPage();
    let submissions = 0;
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/tasks" && request.method() === "POST") submissions++; });
    await page.route("**/api/tasks/layer-task", route => route.fulfill({ json: { code: 0, data: { ...completedLayerTask(), status: "running", resultState: "NOT_AVAILABLE", outputs: [] }, msg: "ok" } }));
    await open(page, "?auto");
    await startDecomposition(page);
    await page.getByRole("status").filter({ hasText: "正在拆层与保存图层" }).waitFor();
    await page.getByRole("button", { name: "停止等待", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "已停止等待" }).waitFor();
    await page.getByRole("button", { name: "重新拆层", exact: true }).click();
    await page.getByRole("button", { name: "允许重新拆层", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "原拆层任务仍在运行" }).waitFor();
    expect(submissions).toBe(1);
    expect(await page.getByRole("dialog").filter({ hasText: "原拆层任务尚未确认结束" }).count()).toBe(0);
    await page.close();
});

test("提交回执丢失后重新打开按原编号查询，不重新提交", async () => {
    const page = await browser.newPage();
    let submissions = 0, operation = "", lookups = 0;
    await page.route("**/api/tasks", async route => {
        submissions++;
        expect(route.request().postDataJSON().input.prompt).toBe("");
        operation = route.request().postDataJSON().input.metadata.clientOperationId;
        await route.abort("failed");
    });
    await page.route("**/api/tasks/by-operation/**", async route => {
        lookups++;
        expect(decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1)!)).toBe(operation);
        await route.fulfill({ json: { code: 0, data: completedLayerTask(), msg: "ok" } });
    });
    await page.route("**/api/tasks/layer-task", route => route.fulfill({ json: { code: 0, data: completedLayerTask(), msg: "ok" } }));
    await open(page, "?auto");
    await startDecomposition(page);
    await page.getByRole("alert").waitFor();
    await open(page, "?auto");
    await page.getByRole("button", { name: "继续获取原任务", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "图层已取回" }).waitFor();
    expect(submissions).toBe(1);
    expect(lookups).toBe(1);
    expect(await page.getByLabel("拆层提示词", { exact: true }).isDisabled()).toBe(false);
    await page.close();
});

test("停止等待后可继续原任务，不发送上游取消或新建请求", async () => {
    const page = await browser.newPage();
    let submissions = 0, cancellations = 0, queries = 0, complete = false;
    page.on("request", request => {
        const path = new URL(request.url()).pathname;
        if (path === "/api/tasks" && request.method() === "POST") submissions++;
        if (path.endsWith("/cancel")) cancellations++;
    });
    await page.route("**/api/tasks/layer-task", route => {
        queries++;
        return route.fulfill({ json: { code: 0, data: complete ? completedLayerTask() : { ...completedLayerTask(), status: "running", resultState: "NOT_AVAILABLE" }, msg: "ok" } });
    });
    await open(page, "?auto");
    await startDecomposition(page);
    await page.getByRole("status").filter({ hasText: "正在拆层与保存图层" }).waitFor();
    expect(await page.getByLabel("拆层提示词", { exact: true }).isVisible()).toBe(false);
    expect(await page.locator(".image-layers-manual").isVisible()).toBe(false);
    expect(await page.getByRole("button", { name: "生成 PSD 与预览", exact: true }).count()).toBe(0);
    await page.screenshot({ path: resolve(outputDir, "source-running-compact.png"), fullPage: true, animations: "disabled" });
    await page.getByRole("button", { name: "停止等待", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "已停止等待" }).waitFor();
    expect(queries).toBeGreaterThan(0);
    complete = true;
    await page.getByRole("button", { name: "继续获取原任务", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "图层已取回" }).waitFor();
    expect(submissions).toBe(1);
    expect(cancellations).toBe(0);
    await page.close();
});

test("原图要求公网链接时可取消再填写，保持同次提交编号", async () => {
    const page = await browser.newPage();
    const submitted: any[] = [];
    await page.route("**/api/tasks", async route => {
        const input = route.request().postDataJSON().input;
        submitted.push(input);
        if (!input.referenceImages[0].url) return route.fulfill({ status: 400, json: { code: 400, msg: "需要在线原图", reason: "reference_media_requires_url", details: { requiredReferences: [{ kind: "image", index: 0 }] } } });
        return route.fulfill({ json: { code: 0, data: completedLayerTask(), msg: "ok" } });
    });
    await page.route("**/api/tasks/layer-task", route => route.fulfill({ json: { code: 0, data: completedLayerTask(), msg: "ok" } }));
    await open(page, "?auto");
    await page.locator(".image-layers-advanced > summary").click();
    await page.getByLabel("拆层提示词", { exact: true }).fill("人物和背景分开");
    await startDecomposition(page);
    const links = page.getByRole("dialog").filter({ hasText: "填写参考素材链接" });
    await links.getByRole("button", { name: /^取\s*消$/ }).click();
    await page.getByRole("alert").waitFor();
    expect(await page.getByRole("button", { name: "自动拆层", exact: true }).isEnabled()).toBe(true);
    await startDecomposition(page);
    await links.getByLabel("参考图片 1").fill("https://images.example/original.png");
    await links.getByRole("button", { name: "使用链接并生成", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "图层已取回" }).waitFor();
    expect(submitted.length).toBe(3);
    expect(submitted.every(input => input.prompt === "人物和背景分开" && input.referenceImages.length === 1)).toBe(true);
    expect(submitted[1].metadata.clientOperationId).toBe(submitted[2].metadata.clientOperationId);
    expect(submitted[2].referenceImages[0].url).toBe("https://images.example/original.png");
    await page.close();
});

test("创作入口到真实 Worker 导出、重新整理和下载重试", async () => {
    uploads = []; rejectUpload = false;
    const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    await open(page, "?auto");
    await fetchLayerFixtures(page, layerFiles);
    await page.getByLabel("图层 2 名称").fill("蓝色文字");
    await page.getByRole("img", { name: "图层合成预览，选择图层后可拖动", exact: true }).waitFor();
    rejectUpload = true;
    await page.getByRole("button", { name: "导出 PSD", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "资源保存失败" }).waitFor();
    rejectUpload = false;
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "导出 PSD", exact: true }).click();
    await download;
    expect(uploads.length).toBe(1);
    const psd = readPsd(uploads[0], { useImageData: true });
    expect(psd.children?.map(layer => layer.name)).toEqual(["红色底层", "蓝色文字"]);
    expect(Array.from(psd.imageData!.data.slice(0, 4))).toEqual([127, 0, 128, 255]);
    await Bun.write(resolve(outputDir, "two-layers.psd"), uploads[0]);
    await page.getByRole("button", { name: "显示 蓝色文字", exact: true }).click();
    expect(await page.getByRole("button", { name: "显示 蓝色文字", exact: true }).getAttribute("aria-pressed")).toBe("false");
    expect(await page.getByRole("button", { name: "导出 PSD", exact: true }).isEnabled()).toBe(true);
    await page.getByRole("img", { name: "图层合成预览，选择图层后可拖动", exact: true }).waitFor();
    const archiveDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "更多操作" }).click();
    await page.getByRole("menuitem", { name: "下载图层包（PNG）", exact: true }).click();
    await archiveDownload;
    const archive = unzipSync(uploads.at(-1)!);
    const manifest = JSON.parse(strFromU8(archive["manifest.json"]));
    expect(manifest.layerOrder).toBe("bottom-to-top");
    expect(manifest.layers[1].visible).toBe(false);
    expect(Array.from(archive["layers/02.png"])).toEqual(Array.from(layerFiles[1].buffer));
    await page.getByRole("button", { name: "导出 PSD", exact: true }).waitFor({ state: "visible" });
    await page.waitForFunction(() => !document.querySelector('.image-layers-dialog .app-dialog-footer .ant-btn-primary')?.hasAttribute('disabled'));
    const buttonStyle = await page.getByRole("button", { name: "保存作品", exact: true }).evaluate(async element => {
        await Promise.all(element.getAnimations({ subtree: true }).filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})));
        const style = getComputedStyle(element), text = getComputedStyle(element.querySelector("span")!);
        return { disabled: element.hasAttribute("disabled"), color: style.color, background: style.backgroundColor, text: text.color, opacity: style.opacity, textOpacity: text.opacity };
    });
    await Bun.write(resolve(outputDir, "button-style.json"), JSON.stringify(buttonStyle, null, 2));
    expect(buttonStyle.disabled).toBe(false);
    expect(buttonStyle.text).not.toBe(buttonStyle.background);
    const luminance = (color: string) => color.match(/\d+/g)!.slice(0, 3).map(Number).map(value => { const channel = value / 255; return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4; }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const foreground = luminance(buttonStyle.text), background = luminance(buttonStyle.background);
    expect((Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05)).toBeGreaterThanOrEqual(4.5);
    const revisedDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "导出 PSD", exact: true }).click();
    const downloaded = await revisedDownload;
    expect(await downloaded.failure()).toBeNull();
    const revised = readPsd(uploads.at(-1)!, { useImageData: true });
    expect(revised.children?.[1].hidden).toBe(true);
    expect(Array.from(revised.imageData!.data.slice(0, 4))).toEqual([255, 0, 0, 255]);
    await page.waitForFunction(() => !document.querySelector('.image-layers-dialog .app-dialog-footer .ant-btn-primary')?.hasAttribute('disabled'));
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: resolve(outputDir, "light-final.png"), fullPage: true, animations: "disabled" });
    await page.getByRole("button", { name: "保存作品", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "分层作品已保存到当前工作区" }).waitFor();
    await page.getByRole("button", { name: "关闭", exact: true }).last().click();
    await page.getByRole("button", { name: "切换媒体类型" }).click();
    expect(await page.getByRole("button", { name: "导出PSD" }).count()).toBe(0);
    expect(errors).toEqual([]);
    await page.close();
});

test("鼠标和触摸拖拽图层后，键盘排序与 PSD 实际叠放一致", async () => {
    for (const touch of [false, true]) {
        uploads = []; rejectUpload = false;
        const context = await browser.newContext({ viewport: { width: 1200, height: 850 }, hasTouch: touch });
        const page = await context.newPage();
        const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
        await open(page, touch ? "?dark&auto" : "?auto");
        if (touch) { await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ reducedMotion: "reduce" }); }
        await fetchLayerFixtures(page, layerFiles);
        await page.getByRole("img", { name: "图层合成预览，选择图层后可拖动", exact: true }).waitFor();
        await page.getByRole("region", { name: "图层列表" }).scrollIntoViewIfNeeded();
        const source = (await page.getByRole("button", { name: "拖动排序 蓝色半透明", exact: true }).boundingBox())!;
        const target = (await page.getByRole("button", { name: "拖动排序 红色底层", exact: true }).boundingBox())!;
        const start = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
        const end = { x: target.x + target.width / 2, y: target.y + target.height / 2 + 12 };
        const session = touch ? await context.newCDPSession(page) : undefined;
        if (session) await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...start, id: 1 }] });
        else { await page.mouse.move(start.x, start.y); await page.mouse.down(); }
        for (let step = 1; step <= 18; step++) {
            const position = { x: start.x + (end.x - start.x) * step / 18, y: start.y + (end.y - start.y) * step / 18 };
            if (session) await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...position, id: 1 }] });
            else await page.mouse.move(position.x, position.y);
            await page.evaluate(() => new Promise(requestAnimationFrame));
        }
        if (session) await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        else await page.mouse.up();
        await page.waitForFunction(() => document.querySelector<HTMLLIElement>(".image-layers-row")?.getAttribute("aria-label") === "红色底层");
        expect(await page.getByRole("button", { name: "导出 PSD", exact: true }).isEnabled()).toBe(true);
        expect(await page.getByRole("img", { name: "图层合成预览，选择图层后可拖动", exact: true }).count()).toBe(1);
        await page.getByRole("button", { name: "拖动排序 红色底层", exact: true }).press("ArrowDown");
        await page.waitForFunction(() => document.querySelector(".image-layers-row")?.getAttribute("aria-label") === "蓝色半透明");
        if (touch) {
            await page.getByRole("button", { name: "拖动排序 红色底层", exact: true }).press("ArrowUp");
        } else {
            await page.getByRole("listitem", { name: "红色底层", exact: true }).click();
            await page.getByRole("button", { name: "图层设置 红色底层", exact: true }).click();
            await page.locator(".image-layers-layer-settings").waitFor();
            await page.waitForFunction(() => {
                const bounds = document.querySelector(".image-layers-layer-settings")?.getBoundingClientRect();
                return bounds && bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight;
            }, undefined, { timeout: 5000 });
            await page.screenshot({ path: resolve(outputDir, "layer-properties-mouse.png"), fullPage: true, animations: "disabled" });
            await page.getByRole("button", { name: "图层设置 红色底层", exact: true }).press("Escape");
            await page.getByRole("button", { name: "拖动排序 红色底层", exact: true }).press("ArrowUp");
        }
        await page.waitForFunction(() => document.querySelector(".image-layers-row")?.getAttribute("aria-label") === "红色底层");
        await page.getByRole("img", { name: "图层合成预览，选择图层后可拖动", exact: true }).waitFor();
        const download = page.waitForEvent("download");
        await page.getByRole("button", { name: "导出 PSD", exact: true }).click();
        await download;
        const result = readPsd(uploads.at(-1)!, { useImageData: true });
        expect(result.children?.map(layer => layer.name)).toEqual(["蓝色半透明", "红色底层"]);
        expect(Array.from(result.imageData!.data.slice(0, 4))).toEqual([255, 0, 0, 255]);
        await page.getByRole("button", { name: /^原\s*图$/ }).click();
        await page.getByAltText("分层前的原图").waitFor();
        await page.getByRole("button", { name: "合成", exact: true }).click();
        await page.getByRole("img", { name: "图层合成预览，选择图层后可拖动", exact: true }).waitFor();
        expect(errors).toEqual([]);
        await context.close();
    }
});

test("多图层拖至列表边缘可滚动排序，导出保留完整层序", async () => {
    uploads = []; rejectUpload = false;
    const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
    await open(page, "?dark&auto");
    const files = Array.from({ length: 8 }, (_, index) => ({ name: `图层${index + 1}.png`, mimeType: "image/png", buffer: Buffer.from(rgbaPng(64, 48, [24 * index, 150, 210, 255])) }));
    await fetchLayerFixtures(page, files);
    await page.getByRole("button", { name: "拖动排序 图层8", exact: true }).waitFor();
    const scroll = page.locator(".image-layers-list-scroll");
    await scroll.scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(outputDir, "layers-editor-desktop.png"), fullPage: true, animations: "disabled" });
    const source = (await page.getByRole("button", { name: "拖动排序 图层8", exact: true }).boundingBox())!;
    const bounds = (await scroll.boundingBox())!;
    const start = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
    const edge = bounds.y + bounds.height - 8;
    await page.mouse.move(start.x, start.y); await page.mouse.down();
    for (let step = 1; step <= 24; step++) {
        await page.mouse.move(start.x, start.y + (edge - start.y) * step / 24);
        await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    for (let step = 0; step < 64; step++) {
        await page.mouse.move(start.x, edge + step % 2);
        await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector(".image-layers-row:last-child")?.getAttribute("aria-label") === "图层8");
    expect(await scroll.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    expect(await page.locator(".image-layers-row").count()).toBe(8);
    await page.getByRole("img", { name: "图层合成预览，选择图层后可拖动", exact: true }).waitFor();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "导出 PSD", exact: true }).click();
    await download;
    const result = readPsd(uploads.at(-1)!, { useImageData: true });
    expect(result.children?.map(layer => layer.name)).toEqual(["图层8", "图层1", "图层2", "图层3", "图层4", "图层5", "图层6", "图层7"]);
    await page.close();
});

test("桌面 PNG 图层包显示保存反馈，失败或取消后重用已保存资源", async () => {
    uploads = []; rejectUpload = false;
    const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
    let submissions = 0;
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/tasks" && request.method() === "POST") submissions++; });
    await open(page, "?dark&auto");
    await page.evaluate(() => {
        const fixture = window as any;
        fixture.layerSaveCalls = [];
        fixture.go = { main: { DesktopApp: { SaveOwnedMedia: (name: string, resourceId: string) => {
            fixture.layerSaveCalls.push({ name, resourceId });
            if (fixture.layerSaveCalls.length === 1) return new Promise((_resolve, reject) => { fixture.rejectLayerSave = reject; });
            return Promise.resolve(fixture.layerSaveCalls.length !== 2);
        } } } };
    });
    await fetchLayerFixtures(page, layerFiles);
    const more = page.getByRole("button", { name: "更多操作" });
    const download = async () => { await more.click(); await page.getByRole("menuitem", { name: "下载图层包（PNG）", exact: true }).click(); };
    await download();
    const feedback = page.locator(".image-layers-feedback");
    await feedback.getByRole("status").filter({ hasText: "正在下载 PNG 图层包" }).waitFor();
    expect(await more.isDisabled()).toBe(true);
    await page.getByRole("region", { name: "图层列表" }).scrollIntoViewIfNeeded();
    expect(await feedback.evaluate(element => { const box = element.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; })).toBe(true);
    await page.screenshot({ path: resolve(outputDir, "image-layers-download-feedback.png"), fullPage: true, animations: "disabled" });
    await page.evaluate(() => (window as any).rejectLayerSave(new Error("无法写入所选位置")));
    await feedback.getByRole("alert").filter({ hasText: "无法写入所选位置" }).waitFor();
    expect(await more.isEnabled()).toBe(true);
    await download();
    await feedback.getByRole("status").filter({ hasText: "已取消另存为，可再次下载" }).waitFor();
    await download();
    await feedback.getByRole("status").filter({ hasText: "PNG 图层 ZIP 包已保存到资源库" }).waitFor();
    const saves = await page.evaluate(() => (window as any).layerSaveCalls);
    expect(saves).toHaveLength(3);
    expect(saves.map((item: { resourceId: string }) => item.resourceId)).toEqual(["psd-1", "psd-1", "psd-1"]);
    expect(saves.every((item: { name: string }) => item.name.endsWith("_图层.zip"))).toBe(true);
    expect(uploads).toHaveLength(1);
    const archive = unzipSync(uploads[0]);
    expect(Object.keys(archive).sort()).toEqual(["layers/01.png", "layers/02.png", "manifest.json"]);
    expect(submissions).toBe(1);
    await page.close();
});

test("深色窄屏图层界面与固定下载操作", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await open(page, "?dark&auto");
    await fetchLayerFixtures(page, layerFiles);
    await page.getByRole("listitem", { name: "红色底层", exact: true }).click();
    await page.getByRole("button", { name: "图层设置 红色底层", exact: true }).click();
    await page.getByRole("button", { name: "图层设置 红色底层", exact: true }).press("Escape");
    await page.getByRole("button", { name: "拖动排序 红色底层", exact: true }).press("ArrowUp");
    await page.getByRole("img", { name: "图层合成预览，选择图层后可拖动", exact: true }).waitFor();
    await page.waitForFunction(() => !document.querySelector('.image-layers-dialog .app-dialog-footer .ant-btn-primary')?.hasAttribute('disabled'));
    const dialog = page.getByRole("dialog");
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    const footer = page.locator(".image-layers-dialog .app-dialog-footer");
    const bounds = await footer.boundingBox();
    expect(bounds!.height).toBeLessThan(120);
    for (const button of await footer.getByRole("button").all()) {
        const box = (await button.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(12);
        expect(box.x + box.width).toBeLessThanOrEqual(378);
        expect(box.y + box.height).toBeLessThanOrEqual(844);
        expect(box.height).toBeGreaterThanOrEqual(44);
    }
    await page.locator(".image-layers-dialog .app-dialog-body").evaluate(element => { element.scrollTop = 0; });
    await page.screenshot({ path: resolve(outputDir, "dark-mobile-final.png"), fullPage: true, animations: "disabled" });
    await page.getByLabel("图层 1 名称").scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(outputDir, "dark-mobile-layers-final.png"), fullPage: true, animations: "disabled" });
    await page.setViewportSize({ width: 320, height: 568 });
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    for (const button of await footer.getByRole("button").all()) {
        const box = (await button.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(308);
        expect(box.y + box.height).toBeLessThanOrEqual(568);
    }
    await page.close();
});

test("紧凑图层列表支持改名、透明度编辑和浮层键盘退出", async () => {
    uploads = []; rejectUpload = false;
    const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
    await open(page, "?auto");
    await fetchLayerFixtures(page, layerFiles);
    const row = page.getByRole("listitem", { name: "蓝色半透明", exact: true });
    expect((await row.boundingBox())!.height).toBeLessThanOrEqual(56);
    expect(await page.locator(".image-layers-properties-trigger").count()).toBe(1);
    expect(await page.getByRole("button", { name: /^(上移|下移)/ }).count()).toBe(0);
    const preview = (await page.getByRole("region", { name: "画面预览", exact: true }).boundingBox())!;
    const editor = (await page.getByRole("region", { name: "图层列表", exact: true }).boundingBox())!;
    expect(Math.abs(preview.y - editor.y)).toBeLessThanOrEqual(1);
    expect(preview.width).toBeGreaterThan(editor.width);
    await page.getByRole("button", { name: "重命名 蓝色半透明", exact: true }).click();
    expect(await page.getByLabel("图层 2 名称", { exact: true }).evaluate(element => element === document.activeElement)).toBe(true);
    await page.getByLabel("图层 2 名称", { exact: true }).fill("前景");
    const settings = page.getByRole("button", { name: "图层设置 前景", exact: true });
    await settings.focus();
    await settings.press("Enter");
    const opacity = page.getByRole("spinbutton", { name: "图层 2 透明度百分比", exact: true });
    await opacity.fill("50");
    await opacity.press("Escape");
    expect(await settings.getAttribute("aria-expanded")).toBe("false");
    expect(await settings.evaluate(element => element === document.activeElement)).toBe(true);
    expect(await page.getByRole("dialog").isVisible()).toBe(true);
    await settings.click();
    const x = page.getByRole("spinbutton", { name: "前景 X 坐标", exact: true });
    const restore = page.getByRole("button", { name: "恢复初始位置", exact: true });
    expect(await restore.isDisabled()).toBe(true);
    await x.fill("8"); await x.press("Tab");
    await page.getByRole("checkbox", { name: "锁定位置", exact: true }).check();
    expect(await restore.isDisabled()).toBe(true);
    await page.getByRole("checkbox", { name: "锁定位置", exact: true }).uncheck();
    await restore.click();
    expect(await x.inputValue()).toBe("0");
    await x.press("Escape");
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    await settings.click();
    expect(await x.inputValue()).toBe("8");
    await x.press("Escape");
    await page.getByRole("button", { name: "重做", exact: true }).click();
    await settings.click();
    expect(await x.inputValue()).toBe("0");
    await x.press("Escape");
    await page.getByRole("button", { name: "更多操作", exact: true }).click();
    expect(await page.getByRole("menuitem").allTextContents()).toEqual(["下载图层包（PNG）", "下载合成图"]);
    await page.getByRole("menuitem").first().press("Escape");
    await page.getByRole("heading", { name: /^图层/ }).click();
    await page.screenshot({ path: resolve(outputDir, "layers-editor-compact-light.png"), fullPage: true, animations: "disabled" });
    await page.getByRole("img", { name: "图层合成预览，选择图层后可拖动", exact: true }).waitFor();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "导出 PSD", exact: true }).click();
    await download;
    const result = readPsd(uploads.at(-1)!, { useImageData: true });
    expect(result.children?.[1].name).toBe("前景");
    expect(result.children?.[1].opacity).toBeCloseTo(.5, 2);
    await page.close();
});

test("桌面拆出图层菜单支持全选和单层选择", async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
    let submissions = 0;
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/tasks" && request.method() === "POST") submissions++; });
    await page.goto(`${server.url}?auto&extract`);
    await page.getByRole("dialog").waitFor();
    await fetchLayerFixtures(page, layerFiles);
    await page.getByRole("button", { name: "更多操作", exact: true }).click();
    expect(await page.getByRole("menuitem").allTextContents()).toEqual(["拆出图层…", "下载图层包（PNG）", "下载合成图"]);
    await page.getByRole("menuitem", { name: "拆出图层…", exact: true }).click();
    const all = page.getByRole("checkbox", { name: "全选图层", exact: true });
    expect(await page.getByRole("button", { name: "拆出（0）", exact: true }).isDisabled()).toBe(true);
    await all.check();
    expect(await page.getByRole("checkbox", { name: "选择 红色底层", exact: true }).isChecked()).toBe(true);
    expect(await page.getByRole("checkbox", { name: "选择 蓝色半透明", exact: true }).isChecked()).toBe(true);
    await all.uncheck();
    await page.getByRole("checkbox", { name: "选择 蓝色半透明", exact: true }).check();
    await page.getByRole("button", { name: "拆出（1）", exact: true }).click();
    await page.waitForFunction(() => Array.isArray((window as any).extractedLayerNames));
    expect(await page.evaluate(() => (window as any).extractedLayerNames)).toEqual(["蓝色半透明"]);
    expect(submissions).toBe(1);
    expect(await all.count()).toBe(0);
    await page.close();
});

test("五层真实 Worker 性能记录与大画布拒绝", async () => {
    const page = await browser.newPage(); await page.goto(server.url.toString());
    await page.waitForFunction(() => Boolean((window as any).imageLayersFixture));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const started = performance.now();
    const sample = await page.evaluate(async () => {
        const api = (window as any).imageLayersFixture;
        const width = 1448, height = 1086;
        const files: File[] = [];
        for (let n = 0; n < 5; n++) {
            const canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext("2d")!;
            const pixels = ctx.createImageData(width, height);
            let seed = n + 1;
            for (let i = 0; i < pixels.data.length; i += 4) {
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                pixels.data[i] = seed & 255; pixels.data[i + 1] = seed >>> 8 & 255; pixels.data[i + 2] = seed >>> 16 & 255; pixels.data[i + 3] = n ? 128 : 255;
            }
            ctx.putImageData(pixels, 0, 0);
            files.push(new File([await canvas.convertToBlob({ type: "image/png" })], `图层${n}.png`));
        }
        const doc = await api.imageLayersDocumentFromPngs(files);
        let ticks = 0; const timer = setInterval(() => ticks++, 10);
        const exported = await api.exportImageLayers(doc); clearInterval(timer);
        const tooLarge = { ...doc, width: 4096, height: 4096 };
        const rejected = await api.exportImageLayers(tooLarge).then(() => false, () => true);
        const response = await fetch("/evidence.psd", { method: "POST", body: exported.psd });
        if (!response.ok) throw new Error("样本写入失败");
        return { width, height, layers: 5, ticks, elapsedMs: exported.elapsedMs, psdBytes: exported.psd.size, rejected };
    });
    await Bun.write(resolve(outputDir, "performance.json"), JSON.stringify({ ...sample, cpuThrottle: 4, wallMs: Math.round(performance.now() - started), note: "当前机器 Chrome CPU 限速模拟，非目标低配设备峰值内存验收" }, null, 2));
    expect(sample.ticks).toBeGreaterThan(0); expect(sample.rejected).toBe(true);
    expect(readPsd(await Bun.file(resolve(outputDir, "five-layers.psd")).arrayBuffer(), { skipLayerImageData: true, skipCompositeImageData: true }).children?.length).toBe(5);
    await page.close();
});

test("真实 Worker 可取消、拒绝并发且作用域切换会停止", async () => {
    const page = await browser.newPage(); await page.goto(server.url.toString());
    await page.waitForFunction(() => Boolean((window as any).imageLayersFixture));
    const result = await page.evaluate(async () => {
        const api = (window as any).imageLayersFixture;
        const canvas = new OffscreenCanvas(512, 512);
        canvas.getContext("2d")!.fillRect(0, 0, 512, 512);
        const blob = await canvas.convertToBlob({ type: "image/png" });
        const doc = await api.imageLayersDocumentFromPngs([new File([blob], "a.png"), new File([blob], "b.png")]);
        const ctrl = new AbortController();
        const task = api.exportImageLayers(doc, { signal: ctrl.signal }).catch((error: Error) => error.name);
        const concurrent = await api.exportImageLayers(doc).catch((error: Error) => error.message);
        ctrl.abort(); const aborted = await task;
        const switched = api.exportImageLayers(doc).catch((error: Error) => error.message);
        api.setActiveUserScope("other");
        const scope = await switched;
        const retry = await api.exportImageLayers(doc);
        return { concurrent, aborted, scope, bytes: retry.psd.size };
    });
    expect(result.concurrent).toContain("已有图层"); expect(result.aborted).toBe("AbortError"); expect(result.scope).toContain("工作区已切换"); expect(result.bytes).toBeGreaterThan(100);
    await page.close();
});
