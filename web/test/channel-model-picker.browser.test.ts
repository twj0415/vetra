import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { productCss } from "./fixtures/product-css";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
beforeAll(async () => {
    const build = await Bun.build({ entrypoints: [import.meta.dir + "/fixtures/channel-model-picker-harness.tsx"], target: "browser", define: { "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "import.meta.env.MODE": '"production"', "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"', "import.meta.env.VITE_CANVAS_BACKEND_URL": '"/api"', "process.env.NODE_ENV": '"production"' }, plugins: [{ name: "source", setup(builder) {
        builder.onResolve({ filter: /^@\/components\/model-logo$/ }, () => ({ path: "model-logo", namespace: "test-icons" }));
        builder.onLoad({ filter: /.*/, namespace: "test-icons" }, () => ({ contents: "export function ModelLogo() { return null; }", loader: "js" }));
        builder.onResolve({ filter: /^@\// }, args => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
    } }] });
    if (!build.success) throw new Error(build.logs.join("\n"));
    const js = await build.outputs.find(o => o.path.endsWith(".js"))!.text();
    const css = await productCss() + (await build.outputs.find(o => o.path.endsWith(".css"))?.text() || "");
    server = Bun.serve({ port: 0, fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/harness.js") return new Response(js, { headers: { "Content-Type": "application/javascript" } });
        if (path === "/harness.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
        if (path.startsWith("/api/")) return Response.json({ code: 0, data: {} });
        const dark = new URL(req.url).searchParams.has("dark");
        return new Response(`<html class="${dark ? "dark" : ""}"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/harness.css"><body class="app-product-overlays app-user-workspace"><div id="root"></div><script type="module" src="/harness.js"></script></body></html>`, { headers: { "Content-Type": "text/html" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p): p is string => Boolean(p && existsSync(p)));
    browser = await chromium.launch({ executablePath, headless: true });
}, 120000);
afterAll(async () => { await browser?.close(); server?.stop(true); });

for (const width of [390, 1280]) for (const dark of [false, true]) {
    test(`底部模型菜单点击预览、自适应等高和限高滚动：${width}/${dark ? "深色" : "浅色"}`, async () => {
        const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
        page.setDefaultTimeout(5000);
        try {
            await page.goto(server.url.toString() + (dark ? "?dark" : ""));
            const trigger = page.getByRole("combobox", { name: "底部模型", exact: true });
            await trigger.click();
            const popup = page.locator(".bottom-model-popup:not(.ant-select-dropdown-hidden)");
            const channels = popup.locator(".ant-cascader-menu").first();
            const models = popup.locator(".ant-cascader-menu").last();
            await models.getByText("绘图模型 41", { exact: true }).waitFor();
            await page.waitForTimeout(300);
            const initialPopupHeight = (await popup.boundingBox())!.height;
            const channelBox = (await channels.boundingBox())!;
            const modelBox = (await models.boundingBox())!;
            expect(Math.abs(channelBox.height - modelBox.height)).toBeLessThan(1);
            expect(modelBox.height).toBeLessThanOrEqual(301);
            expect(Math.abs(channelBox.y - modelBox.y)).toBeLessThan(1);
            expect(await popup.locator(".ant-cascader-menu-item[title]").count()).toBe(0);
            expect(await models.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
            await channels.getByText("渠道 A", { exact: true }).hover();
            expect(await models.locator(".ant-cascader-menu-item").count()).toBe(42);
            const hoveredChannel = channels.locator(".ant-cascader-menu-item-active");
            expect(await hoveredChannel.evaluate(element => getComputedStyle(element).boxShadow)).not.toBe("none");
            await channels.getByText("渠道 A", { exact: true }).click();
            await page.waitForFunction(() => document.querySelectorAll(".bottom-model-popup:not(.ant-select-dropdown-hidden) .ant-cascader-menu:last-child .ant-cascader-menu-item").length === 2);
            expect(await models.locator(".ant-cascader-menu-item").count()).toBe(2);
            const shortPopupHeight = (await popup.boundingBox())!.height;
            expect(shortPopupHeight).toBeLessThan(initialPopupHeight);
            expect(Math.abs((await channels.boundingBox())!.height - (await models.boundingBox())!.height)).toBeLessThan(1);
            expect(await page.getByTestId("bottom-selected-model").textContent()).toBe("b::image-1");
            expect(await models.locator('[aria-checked="true"]').allInnerTexts()).toEqual([]);
            await channels.getByText("渠道 B", { exact: true }).click();
            await page.waitForFunction(() => document.querySelectorAll(".bottom-model-popup:not(.ant-select-dropdown-hidden) .ant-cascader-menu:last-child .ant-cascader-menu-item").length === 42);
            expect((await popup.boundingBox())!.height).toBeGreaterThan(shortPopupHeight);
            expect((await popup.boundingBox())!.height).toBeLessThanOrEqual(302);
            expect(Math.abs((await channels.boundingBox())!.height - (await models.boundingBox())!.height)).toBeLessThan(1);
            const checkedModel = models.locator('[aria-checked="true"]');
            expect(await checkedModel.getByText("同名生图模型", { exact: true }).count()).toBe(1);
            expect(await checkedModel.locator(".channel-model-select-check").count()).toBe(0);
            expect(await checkedModel.evaluate(element => getComputedStyle(element).fontWeight)).toBe("600");
            expect(await models.locator('[aria-checked="false"]').first().evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe(await checkedModel.evaluate(element => getComputedStyle(element).backgroundColor));
            expect(await page.getByTestId("bottom-selected-model").textContent()).toBe("b::image-1");
            await channels.getByText("渠道 A", { exact: true }).click();
            await page.waitForFunction(() => document.querySelectorAll(".bottom-model-popup:not(.ant-select-dropdown-hidden) .ant-cascader-menu:last-child .ant-cascader-menu-item").length === 2);
            expect(await models.locator('[aria-checked="true"]').count()).toBe(0);
            await channels.getByText("渠道 B", { exact: true }).click();
            await page.waitForFunction(() => document.querySelectorAll(".bottom-model-popup:not(.ant-select-dropdown-hidden) .ant-cascader-menu:last-child .ant-cascader-menu-item").length === 42);
            const popupBox = (await popup.boundingBox())!;
            expect(popupBox.x).toBeGreaterThanOrEqual(0);
            expect(popupBox.x + popupBox.width).toBeLessThanOrEqual(width + 1);
            expect(popupBox.y).toBeGreaterThanOrEqual(0);
            expect(await popup.evaluate(element => getComputedStyle(element).boxShadow)).not.toBe("none");
            expect(await popup.evaluate(element => getComputedStyle(element).backdropFilter)).toBe("none");
            if (width === 1280) {
                const folder = import.meta.dir + "/../../.local/cache/model-selection"; mkdirSync(folder, { recursive: true });
                await page.screenshot({ path: `${folder}/bottom-${dark ? "dark" : "light"}.png` });
            }
            const last = models.getByText("绘图模型 41", { exact: true });
            await last.scrollIntoViewIfNeeded();
            await last.click();
            expect(await page.getByTestId("bottom-selected-model").textContent()).toBe("b::image-41");
            await popup.waitFor({ state: "hidden" });
            await trigger.click();
            await page.waitForFunction(() => document.querySelectorAll(".bottom-model-popup:not(.ant-select-dropdown-hidden) .ant-cascader-menu:last-child .ant-cascader-menu-item").length === 42);
            await models.getByText("绘图模型 41", { exact: true }).waitFor();
            expect(await models.locator('[aria-checked="true"]').innerText()).toContain("绘图模型 41");
            expect(await models.getByText("绘图模型 41", { exact: true }).evaluate(element => {
                const bounds = element.getBoundingClientRect();
                const column = element.closest(".ant-cascader-menu")!.getBoundingClientRect();
                return bounds.top >= column.top && bounds.bottom <= column.bottom;
            })).toBe(true);
            await page.keyboard.press("Escape");
            await trigger.fill("无匹配结果");
            await page.getByText("没有匹配的渠道或模型", { exact: true }).waitFor();
            await trigger.fill("image-41");
            await popup.getByText("绘图模型 41 · 渠道 B", { exact: true }).waitFor();
            await page.keyboard.press("ArrowDown");
            await page.keyboard.press("Enter");
            expect(await page.getByTestId("bottom-selected-model").textContent()).toBe("b::image-41");
        } finally { await page.close(); }
    }, 30000);
    test(`左右渠道列表保留同名模型身份、搜索和键盘选择：${width}/${dark ? "深色" : "浅色"}`, async () => {
        const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
        page.setDefaultTimeout(5000);
        try {
            await page.goto(server.url.toString() + (dark ? "?dark" : ""));
            const trigger = page.getByRole("button", { name: "同名生图模型 · 渠道 A", exact: true });
            await trigger.click();
            const menu = page.getByRole("dialog", { name: "选择模型", exact: true });
            const tree = menu.getByRole("tree", { name: "模型渠道" });
            const list = menu.getByRole("listbox");
            expect((await tree.boundingBox())!.x).toBeLessThan((await list.boundingBox())!.x);
            await tree.getByRole("treeitem").filter({ has: page.getByText("渠道 B", { exact: true }) }).click();
            await menu.getByRole("option").filter({ has: page.getByText("同名生图模型", { exact: true }) }).click();
            expect(await page.getByTestId("selected-model").textContent()).toBe("b::image-1");
            await page.getByRole("button", { name: "同名生图模型 · 渠道 B", exact: true }).click();
            const search = menu.getByRole("textbox", { name: "搜索渠道或模型" });
            await search.fill("image-41");
            expect(await tree.getByRole("treeitem").locator("strong").allTextContents()).toEqual(["渠道 B"]);
            expect(await menu.getByRole("option").count()).toBe(1);
            expect(await menu.getByRole("option").getByText("绘图模型 41", { exact: true }).count()).toBe(1);
            await search.press("ArrowDown"); await page.keyboard.press("Enter");
            expect(await page.getByTestId("selected-model").textContent()).toBe("b::image-41");
            await page.getByRole("button", { name: "绘图模型 41 · 渠道 B", exact: true }).click();
            await search.fill("无匹配结果");
            expect(await menu.getByRole("status").textContent()).toContain("没有匹配");
            await search.fill("");
            const box = (await menu.boundingBox())!;
            expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
            expect(box.y + box.height).toBeLessThanOrEqual(801);
            const last = menu.getByRole("option").filter({ has: page.getByText("绘图模型 41", { exact: true }) });
            await last.scrollIntoViewIfNeeded(); expect(await last.isVisible()).toBe(true);
            await search.press("Escape");
            expect(await page.getByRole("button", { name: "绘图模型 41 · 渠道 B", exact: true }).evaluate(el => el === document.activeElement)).toBe(true);
            if (width === 1280) {
                await page.waitForTimeout(200);
                const folder = import.meta.dir + "/../../.local/cache/model-selection"; mkdirSync(folder, { recursive: true });
                await page.screenshot({ path: `${folder}/tree-${dark ? "dark" : "light"}.png` });
            }
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        } catch (error) {
            const folder = import.meta.dir + "/../../.local/cache/model-selection"; mkdirSync(folder, { recursive: true });
            await page.screenshot({ path: `${folder}/failure.png` });
            throw error;
        } finally { await page.close(); }
    }, 30000);
}
