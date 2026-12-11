import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { productCss } from "./fixtures/product-css";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
const screenshots = import.meta.dir + "/../../.local/cache/assistant-context-usage";
beforeAll(async () => {
    const build = await Bun.build({ entrypoints: [import.meta.dir + "/fixtures/assistant-context-usage-harness.tsx"], target: "browser", define: {
        "import.meta.env": "{}", "process.env.NODE_ENV": '"production"',
    }, plugins: [{ name: "source", setup(builder) {
        builder.onResolve({ filter: /^@\/components\/model-logo$/ }, () => ({ path: "model-logo", namespace: "test-icons" }));
        builder.onLoad({ filter: /.*/, namespace: "test-icons" }, () => ({ contents: "export function ModelLogo() { return null; }", loader: "js" }));
        builder.onResolve({ filter: /^@\// }, args => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
    } }] });
    if (!build.success) throw new Error(build.logs.join("\n"));
    const script = await build.outputs.find(file => file.path.endsWith(".js"))!.text();
    const css = await productCss() + (await Promise.all(build.outputs.filter(file => file.path.endsWith(".css")).map(file => file.text()))).join("\n");
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/harness.js") return new Response(script, { headers: { "Content-Type": "application/javascript" } });
        if (url.pathname === "/harness.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
        if (url.pathname.startsWith("/api/")) return Response.json({ code: 0, data: { items: [], channels: [], models: [] } });
        return new Response(`<html class="${url.searchParams.has("dark") ? "dark" : ""}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/harness.css"><body class="app-product-overlays app-user-workspace"><div id="root"></div><script type="module" src="/harness.js"></script></body></html>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ executablePath, headless: true });
    mkdirSync(screenshots, { recursive: true });
}, 120000);
afterAll(async () => { await browser?.close(); server?.stop(true); });

async function popup(page: Page) {
    const content = page.locator(".assistant-context-usage-popover:not(.ant-popover-hidden)");
    await content.waitFor();
    await page.waitForFunction(() => {
        const element = document.querySelector(".assistant-context-usage-popover:not(.ant-popover-hidden)");
        return element && !/ant-zoom-big(?:-fast)?-(?:appear|enter|leave)/.test(element.className);
    }, undefined, { timeout: 5000 });
    const bounds = (await content.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height + 1);
    return content;
}

for (const width of [390, 1280]) for (const dark of [false, true]) for (const layout of ["sidebar", "chat"]) {
    test(`上下文圆环与浮窗：${layout}/${width}/${dark ? "深色" : "浅色"}`, async () => {
        const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
        page.setDefaultTimeout(5000);
        try {
            await page.goto(`${server.url}?${dark ? "dark&" : ""}${layout === "chat" ? "chat" : ""}`);
            const indicator = page.getByRole("button", { name: "上下文用量：约 50% 已用", exact: true });
            await indicator.hover();
            const content = await popup(page);
            expect(await content.textContent()).toContain("约 64k / 128k token");
            expect(await content.locator("div.assistant-context-usage-detail > *").count()).toBe(3);
            const meter = content.getByRole("meter", { name: "上下文用量", exact: true });
            expect(await meter.getAttribute("aria-valuenow")).toBe("50");
            const track = (await meter.boundingBox())!;
            const fill = (await meter.locator(".assistant-context-usage-fill").boundingBox())!;
            expect(fill.width / track.width).toBeCloseTo(0.5, 2);
            const title = (await content.locator(".assistant-context-usage-title").boundingBox())!;
            const values = (await content.locator(".assistant-context-usage-values").boundingBox())!;
            expect(title.x).toBeCloseTo(track.x, 0);
            expect(title.y + title.height).toBeLessThan(track.y);
            expect(track.y + track.height).toBeLessThan(values.y);
            const percentage = (await content.locator("strong").boundingBox())!;
            expect(percentage.x).toBeGreaterThan(track.x + track.width);
            expect(Math.abs(percentage.y + percentage.height / 2 - track.y - track.height / 2)).toBeLessThan(1);
            expect(await indicator.locator("circle").last().getAttribute("stroke-dasharray")).toBe("50 100");
            const send = await page.getByRole("button", { name: "发送", exact: true }).boundingBox();
            const ring = (await indicator.boundingBox())!;
            expect(ring.width).toBe(28);
            expect(ring.height).toBe(28);
            expect(await content.locator("strong").evaluate(element => getComputedStyle(element).fontSize)).toBe("12px");
            expect(await content.locator("span").first().evaluate(element => getComputedStyle(element).fontSize)).toBe("11px");
            const card = (await content.boundingBox())!;
            expect(card.height).toBeGreaterThan(85);
            expect(card.height).toBeLessThan(120);
            expect(card.width).toBeLessThan(200);
            expect(send).not.toBeNull();
            expect(ring.x + ring.width).toBeLessThanOrEqual(send!.x + 1);
            await page.screenshot({ path: `${screenshots}/${layout}-${width}-${dark ? "dark" : "light"}.png` });
            await page.mouse.move(0, 0);
            await indicator.focus();
            await popup(page);
            await indicator.press("Escape");
            await content.waitFor({ state: "hidden" });
            expect(await indicator.getAttribute("aria-expanded")).toBe("false");
        } finally { await page.close(); }
    }, 15000);
}

test("未知、压缩、容量切换和运行中容量", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    try {
        await page.goto(server.url.toString());
        await page.getByRole("button", { name: "清空用量", exact: true }).click();
        const indicator = page.locator(".assistant-context-usage");
        await indicator.tap();
        expect(await (await popup(page)).textContent()).toContain("暂无用量数据");
        expect(await page.getByRole("meter", { name: "上下文用量", exact: true }).count()).toBe(0);
        expect(await indicator.locator("circle").count()).toBe(1);
        expect((await indicator.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await page.getByRole("button", { name: "恢复用量", exact: true }).click();
        await page.getByRole("button", { name: "选择大窗口", exact: true }).click();
        await page.getByRole("button", { name: "上下文用量：约 25% 已用", exact: true }).waitFor();
        await page.getByRole("button", { name: "切换运行状态", exact: true }).click();
        await page.getByRole("button", { name: "上下文用量：约 50% 已用", exact: true }).waitFor();
        await page.getByRole("button", { name: "接近上限", exact: true }).click();
        expect(await indicator.getAttribute("class")).toContain("is-warning");
        await page.getByRole("button", { name: "整理上下文", exact: true }).click();
        await page.getByRole("button", { name: "上下文用量：约 13% 已用", exact: true }).waitFor();
        expect(await indicator.getAttribute("class")).not.toContain("is-warning");
        await indicator.tap();
        const content = await popup(page);
        expect(await content.getByRole("meter").getAttribute("aria-valuenow")).toBe("12.5");
    } finally { await page.close(); }
}, 20000);

test("模型配置显示默认值，保存的自定义容量驱动浮窗", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, reducedMotion: "reduce" });
    try {
        await page.goto(`${server.url}?settings`);
        page.setDefaultTimeout(5000);
        const windowInput = page.locator(".admin-capability-number-field").filter({ hasText: "上下文窗口（token）" }).getByRole("spinbutton");
        const outputInput = page.locator(".admin-capability-number-field").filter({ hasText: "单次输出上限（token）" }).getByRole("spinbutton");
        expect(await windowInput.inputValue()).toBe("128000");
        expect(await outputInput.inputValue()).toBe("16384");
        await windowInput.fill("256000");
        await outputInput.fill("32000");
        await outputInput.press("Tab");
        const indicator = page.getByRole("button", { name: "上下文用量：约 25% 已用", exact: true });
        await indicator.focus();
        expect(await outputInput.inputValue()).toBe("32000");
        expect(await (await popup(page)).textContent()).toContain("约 64k / 256k token");
    } finally { await page.close(); }
}, 15000);
