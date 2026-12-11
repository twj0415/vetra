import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";

let browser: Browser;
let page: Page;
let server: ReturnType<typeof Bun.serve>;
let failList = false;
let failDetail = false;
let delayA = false;
let reads: string[] = [];
let browserErrors: string[] = [];
const task = (id: string) => ({
    id, projectId: `unloaded-${id}`, type: "canvas_text", status: id === "a" ? "running" : "failed",
    prompt: id === "a" ? "跨画布运行任务" : "跨画布失败任务", model: "test-model", progress: 40,
    attempts: 1, createdAt: "2026-09-30T10:00:00Z", updatedAt: "2026-09-30T10:01:00Z",
    ...(id === "b" ? { error: "测试生成失败" } : {}),
});

beforeAll(async () => {
    const result = await build({
        configFile: false, root: resolve(import.meta.dir, ".."), logLevel: "error",
        resolve: { alias: { "@": resolve(import.meta.dir, "../src") } },
        define: { "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"', "import.meta.env.VITE_CANVAS_BACKEND_URL": '"/api"' },
        build: { write: false, minify: false, rollupOptions: { input: resolve(import.meta.dir, "fixtures/task-discovery-harness.tsx") } },
    });
    if (Array.isArray(result) || !("output" in result)) throw new Error("缺少测试构建");
    const assets = new Map(result.output.map(item => ["/" + item.fileName, item.type === "chunk" ? item.code : item.source]));
    const entry = result.output.find(item => item.type === "chunk" && item.isEntry)!;
    const css = result.output.filter(item => item.type === "asset" && item.fileName.endsWith(".css")).map(item => `<link rel="stylesheet" href="/${item.fileName}">`).join("");
    server = Bun.serve({ port: 0, async fetch(request) {
        const url = new URL(request.url);
        const path = url.pathname;
        if (assets.has(path)) return new Response(assets.get(path), { headers: { "Content-Type": path.endsWith(".css") ? "text/css" : "text/javascript" } });
        if (path === "/api/tasks") {
            reads.push(url.pathname + url.search);
            if (failList) return Response.json({ code: 1, msg: "test unavailable" }, { status: 503 });
            return Response.json({ code: 0, data: url.searchParams.get("activeOnly") === "true" ? [task("a")] : [task("a"), task("b")] });
        }
        if (path.startsWith("/api/tasks/")) {
            reads.push(path);
            const id = path.split("/")[3];
            if (id === "a" && delayA) await Bun.sleep(900);
            if (failDetail) return Response.json({ code: 1, msg: "test detail unavailable" }, { status: 503 });
            return Response.json({ code: 0, data: path.endsWith("/logs") ? [] : { ...task(id), prompt: `详情-${id}` } });
        }
        if (path.startsWith("/api/")) return Response.json({ code: 0, data: [] });
        return new Response(`<!doctype html><html><head><meta charset="UTF-8">${css}</head><body><div id="root"></div><script type="module" src="/${entry.fileName}"></script></body></html>`, { headers: { "Content-Type": "text/html" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ executablePath, headless: true });
}, 60_000);

beforeEach(async () => {
    await page?.close();
    failList = false; failDetail = false; delayA = false; reads = []; browserErrors = [];
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.on("pageerror", (error) => browserErrors.push(error.message));
    await page.goto(server.url.toString());
    await page.getByRole("button", { name: "跨画布运行任务", exact: true }).waitFor();
});

afterAll(async () => { await browser?.close(); server?.stop(true); });

test("desktop filters discover running and failed tasks without loaded canvases and deduplicate IDs", async () => {
    expect(await page.locator(".task-record-row").count()).toBe(2);
    expect(await page.getByText("未加载或已移除的画布 · unloaded-a", { exact: true }).isVisible()).toBe(true);
    await page.getByRole("button", { name: /^运行中/ }).click();
    await page.getByRole("button", { name: "跨画布失败任务", exact: true }).waitFor({ state: "hidden" });
    expect(await page.locator(".task-record-row").count()).toBe(1);
    expect(await page.getByRole("button", { name: "跨画布运行任务", exact: true }).isVisible()).toBe(true);
    await page.getByRole("button", { name: /^失败\/取消/ }).click();
    await page.getByRole("button", { name: "跨画布运行任务", exact: true }).waitFor({ state: "hidden" });
    expect(await page.locator(".task-record-row").count()).toBe(1);
    expect(await page.getByRole("button", { name: "跨画布失败任务", exact: true }).isVisible()).toBe(true);
    expect(reads.some((path) => path.includes("activeOnly=true"))).toBe(true);
    expect(browserErrors).toEqual([]);
});

test("detail read failure is visible instead of claiming an empty successful log read", async () => {
    failDetail = true;
    await page.getByRole("button", { name: "跨画布失败任务", exact: true }).click();
    await page.getByText("部分详情或日志读取失败", { exact: true }).waitFor();
    // 详细日志默认收起；展开后要提示“日志未完整读取”，不能显示成“暂无日志”。
    await page.getByText("查看详细日志", { exact: true }).click();
    await page.getByText("日志未完整读取", { exact: true }).waitFor();
    expect(await page.getByText("日志未完整读取", { exact: true }).isVisible()).toBe(true);
    expect(reads).toContain("/api/tasks/b");
    expect(reads).toContain("/api/tasks/b/logs");
    expect(browserErrors).toEqual([]);
});

test("late detail responses neither reopen a closed drawer nor replace a quickly selected task", async () => {
    delayA = true;
    await page.getByRole("button", { name: "跨画布运行任务", exact: true }).click();
    await page.getByRole("dialog").waitFor();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "跨画布失败任务", exact: true }).click();
    await page.getByText("详情-b", { exact: true }).waitFor();
    await page.waitForTimeout(1_100);
    expect(await page.getByText("详情-b", { exact: true }).isVisible()).toBe(true);
    expect(await page.getByText("详情-a", { exact: true }).count()).toBe(0);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "跨画布运行任务", exact: true }).click();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.waitForTimeout(1_100);
    expect(await page.getByRole("dialog").count()).toBe(0);
    expect(browserErrors).toEqual([]);
}, 10_000);

test("failed list reads display an unconfirmed state instead of a successful empty history", async () => {
    failList = true;
    await page.reload();
    await page.getByText("暂时无法确认任务状态", { exact: true }).waitFor();
    expect(await page.getByText("任务状态未完整同步", { exact: true }).isVisible()).toBe(true);
    expect(await page.getByText("还没有任务", { exact: true }).count()).toBe(0);
    expect(browserErrors).toEqual([]);
});

for (const dark of [false, true]) for (const reducedMotion of ["reduce", "no-preference"] as const) {
    test(`任务顶部过滤下拉与详情提示可见且可操作（${dark ? "深色" : "浅色"}，${reducedMotion}）`, async () => {
        await page.emulateMedia({ reducedMotion });
        await page.goto(`${server.url}${dark ? "?dark" : ""}`);
        await page.getByRole("button", { name: "跨画布运行任务", exact: true }).waitFor();
        // 操作行在常见桌面宽度下保持一行：画布、类型、模型三个下拉收进“筛选”弹层。
        await page.setViewportSize({ width: 1180, height: 1000 });
        expect((await page.locator(".collection-page-toolbar").boundingBox())!.height).toBeLessThanOrEqual(40);
        await page.setViewportSize({ width: 1440, height: 1000 });
        expect(await page.locator(".collection-toolbar-controls .ant-select").count()).toBe(0);
        const filterButton = page.locator(".collection-filter-button");
        await filterButton.click();
        const panel = page.locator(".collection-filter-panel");
        await panel.waitFor();
        const selectors = panel.locator(".ant-select");
        expect(await selectors.count()).toBe(3);
        const popup = page.locator(".ant-select-dropdown:visible");
        const assertInViewport = async (target: typeof popup) => {
            await target.waitFor();
            const bounds = (await target.boundingBox())!;
            expect(bounds.width).toBeGreaterThan(0);
            expect(bounds.height).toBeGreaterThan(0);
            expect(bounds.x).toBeGreaterThanOrEqual(0);
            expect(bounds.y).toBeGreaterThanOrEqual(0);
            expect(bounds.x + bounds.width).toBeLessThanOrEqual(1440);
            expect(bounds.y + bounds.height).toBeLessThanOrEqual(1000);
        };
        // 只点可见的选项行；rc-select 另有一份零尺寸的无障碍选项列表，文字相同。
        const option = (text: string) => popup.locator(".ant-select-item-option", { hasText: new RegExp(`^${text}$`) });
        await selectors.nth(0).click();
        await assertInViewport(popup);
        await option("全部画布").click();
        await popup.waitFor({ state: "hidden" });
        // 在下拉里选完选项后，筛选弹层不能跟着关闭。
        expect(await panel.isVisible()).toBe(true);

        await selectors.nth(1).click();
        await assertInViewport(popup);
        await option("图片").click();
        await popup.waitFor({ state: "hidden" });
        await page.locator(".task-record-row").waitFor({ state: "hidden" });
        await selectors.nth(1).click();
        await option("文本").click();
        await popup.waitFor({ state: "hidden" });
        await page.getByRole("button", { name: "跨画布运行任务", exact: true }).waitFor();

        await selectors.nth(2).click();
        await assertInViewport(popup);
        await option("test-model").click();
        await popup.waitFor({ state: "hidden" });
        expect(await selectors.nth(2).innerText()).toContain("test-model");
        expect(await filterButton.innerText()).toContain("2");
        await filterButton.click();
        await panel.waitFor({ state: "hidden" });
        expect(await page.locator(".task-record-row").count()).toBe(2);

        await page.getByRole("button", { name: "查看详情", exact: true }).first().hover();
        await assertInViewport(page.getByRole("tooltip", { name: "查看详情", exact: true }));
        expect(browserErrors).toEqual([]);
    }, 30_000);
}
