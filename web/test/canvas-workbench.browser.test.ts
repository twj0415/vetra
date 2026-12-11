import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "vite";
import { chromium, type Browser, type Page } from "playwright";

setDefaultTimeout(90_000);
let browser: Browser, server: ReturnType<typeof Bun.serve>;
const outputDir = resolve(import.meta.dir, "../../.local/cache/libtv-p1");

beforeAll(async () => {
    const result = await build({ configFile: false, root: resolve(import.meta.dir, ".."), logLevel: "error", resolve: { alias: { "@": resolve(import.meta.dir, "../src") } }, define: { __VETRA_HEAVY_MEDIA_ENABLED__: "false", __APP_VERSION__: '"test"', "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"' }, build: { write: false, minify: false, rollupOptions: { input: resolve(import.meta.dir, "fixtures/canvas-workbench-harness.tsx") } } });
    if (Array.isArray(result) || !("output" in result)) throw new Error("缺少测试构建");
    const assets = new Map(result.output.map(item => ["/" + item.fileName, item.type === "chunk" ? item.code : item.source]));
    const entry = result.output.find(item => item.type === "chunk" && item.isEntry)!;
    const css = result.output.filter(item => item.type === "asset" && item.fileName.endsWith(".css")).map(item => `<link rel="stylesheet" href="/${item.fileName}">`).join("");
    server = Bun.serve({ port: 0, fetch(request) {
        const path = new URL(request.url).pathname;
        if (assets.has(path)) return new Response(assets.get(path), { headers: { "content-type": path.endsWith(".css") ? "text/css" : "text/javascript" } });
        if (path.startsWith("/api/")) return Response.json({ code: 404, msg: "界面夹具不提供业务接口" }, { status: 404 });
        return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${css}<div id="root"></div><script type="module" src="/${entry.fileName}"></script></html>`, { headers: { "content-type": "text/html" } });
    } });
    browser = await chromium.launch({ headless: true, executablePath: [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe"].find((path): path is string => Boolean(path && existsSync(path))) });
    mkdirSync(outputDir, { recursive: true });
});

afterAll(async () => { await browser?.close(); server?.stop(); });
const windowSelector = "aside.canvas-assistant-sidebar";
async function fixture(page: Page, script: string) { return page.evaluate(script); }
async function rect(page: Page) {
    const box = await page.locator(windowSelector).boundingBox();
    if (!box) throw new Error("未找到 Agent 窗口");
    return box;
}

async function dragAssistant(page: Page, dx: number, dy = 0) {
    const header = (await page.locator(".canvas-assistant-header h2").boundingBox())!;
    const x = header.x + header.width / 2;
    const y = header.y + header.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
}

test("空画布中央只显示双击提示，两个添加节点入口均移除占位命令", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${server.url}?empty&chrome`);
    const hint = page.locator(".canvas-freeform-empty-hint");
    await hint.waitFor();
    expect(await hint.textContent()).toBe("双击画布 · 自由生成节点");
    expect(await page.locator(".canvas-freeform-empty-action").count()).toBe(0);
    expect(await page.getByRole("button", { name: /或让助手搭个草案/ }).count()).toBe(0);
    await page.getByRole("button", { name: "添加节点", exact: true }).click();
    const imageCommand = page.getByRole("button", { name: "图片", exact: true });
    await imageCommand.waitFor();
    for (const name of ["脚本", "逐帧拉片", "智能剪辑"]) {
        expect(await page.getByRole("button", { name: new RegExp(name) }).count()).toBe(0);
    }
    await imageCommand.click();
    expect(await page.getByLabel("已执行命令").textContent()).toBe("image");
    await imageCommand.waitFor({ state: "hidden" });
    const hintBox = (await hint.boundingBox())!;
    await page.mouse.dblclick(hintBox.x + hintBox.width / 2, hintBox.y + hintBox.height / 2);
    const contextMenu = page.locator(".canvas-create-menu-surface");
    await contextMenu.waitFor();
    for (const name of ["脚本", "逐帧拉片", "智能剪辑"]) {
        expect(await contextMenu.getByText(name, { exact: true }).count()).toBe(0);
    }
    await contextMenu.getByRole("button", { name: "文本", exact: true }).click();
    expect(await page.getByLabel("已执行命令").textContent()).toBe("text");
    const tokens = await page.evaluate(() => ({ outside: getComputedStyle(document.querySelector("#outside-canvas")!).getPropertyValue("--canvas-agent-surface"), inside: getComputedStyle(document.querySelector("main")!).getPropertyValue("--canvas-agent-surface") }));
    expect(tokens.outside.trim()).toBe("");
    expect(tokens.inside.trim()).toBe("#1e1e1e");
    await page.screenshot({ path: resolve(outputDir, "empty-dark.png"), fullPage: true, animations: "disabled" });
    await fixture(page, "window.canvasWorkbenchFixture.setTheme('light')");
    await page.waitForFunction(() => document.querySelector("main")?.getAttribute("data-canvas-theme") === "light");
    expect(await page.locator("main").evaluate(element => getComputedStyle(element).getPropertyValue("--canvas-agent-input").trim())).toBe("#ffffff");
    await page.screenshot({ path: resolve(outputDir, "empty-light.png"), fullPage: true, animations: "disabled" });
    await page.getByRole("button", { name: "打开画布助手" }).click();
    await page.getByLabel("创作草稿").waitFor();
    expect(errors).toEqual([]);
    await page.close();
});

  test("助手入口支持拖动、键盘打开、位置记忆和视口边界", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${server.url}/?empty&chrome`);
    const launcher = page.getByRole("button", { name: "打开画布助手" });
    const close = page.getByRole("button", { name: "关闭画布助手", exact: true });
    await launcher.waitFor();
    const initial = (await launcher.boundingBox())!;
    const startX = initial.x + initial.width / 2;
    const startY = initial.y + initial.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 150, startY - 100, { steps: 8 });
    await page.mouse.up();

    const moved = (await launcher.boundingBox())!;
    expect(moved.x).toBeCloseTo(initial.x - 150);
    expect(moved.y).toBeCloseTo(initial.y - 100);
    expect(await close.count()).toBe(0);

    await launcher.press("Enter");
    await close.waitFor();
    await close.click();
    await launcher.waitFor();
    expect(await launcher.boundingBox()).toEqual(moved);

    await page.reload();
    await launcher.waitFor();
    expect(await launcher.boundingBox()).toEqual(moved);

    await page.setViewportSize({ width: 960, height: 640 });
    try {
      const resized = (await launcher.boundingBox())!;
      expect(resized.x + resized.width).toBeLessThan(960);
      expect(resized.y + resized.height).toBeLessThan(640);
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });

  test("浮窗拖动、八向缩放、停靠切换和关闭重开保留草稿", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${server.url}?nodes`);
    await page.getByLabel("创作草稿").fill("继续我的短剧创作");
    await page.getByRole("button", { name: "浮动画布助手", exact: true }).click();
    const initial = await rect(page);
    await dragAssistant(page, -160, 40);
    expect((await rect(page)).x).toBeLessThan(initial.x - 100);
    expect(await page.locator(".canvas-assistant-window-edge").count()).toBe(8);
    const handle = (await page.locator(".edge-sw").boundingBox())!;
    const beforeResize = await rect(page);
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down(); await page.mouse.move(handle.x - 60, handle.y - 80, { steps: 5 }); await page.mouse.up();
    const resized = await rect(page);
    expect(resized.width).toBeGreaterThan(beforeResize.width + 40);
    expect(resized.height).toBeLessThan(beforeResize.height - 60);
    await dragAssistant(page, -32);
    expect((await rect(page)).x).toBeCloseTo(resized.x - 32, 0);
    await page.screenshot({ path: resolve(outputDir, "nodes-floating-dark.png"), fullPage: true, animations: "disabled" });
    await page.getByRole("button", { name: "停靠画布助手", exact: true }).click();
    expect(await page.locator(".is-docked").count()).toBe(1);
    expect(await page.getByLabel("创作草稿").inputValue()).toBe("继续我的短剧创作");
    const beforeDockResize = await rect(page);
    await page.getByRole("button", { name: "调整画布助手宽度", exact: true }).focus();
    await page.keyboard.press("ArrowLeft");
    expect((await rect(page)).width).toBeCloseTo(beforeDockResize.width + 16, 0);
    await page.screenshot({ path: resolve(outputDir, "nodes-docked-dark.png"), fullPage: true, animations: "disabled" });
    await page.getByRole("button", { name: "浮动画布助手", exact: true }).click();
    expect((await rect(page)).x).toBeCloseTo(resized.x - 32, 0);
    await page.getByRole("button", { name: "关闭画布助手", exact: true }).click();
    await fixture(page, "window.canvasWorkbenchFixture.setOpen(true)");
    expect(await page.getByLabel("创作草稿").inputValue()).toBe("继续我的短剧创作");
    expect(errors).toEqual([]);
    await page.close();
});

test("窗口偏好按账号保存，视口变小仍可触达，移动端使用抽屉", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${server.url}?nodes`);
    await page.getByRole("button", { name: "浮动画布助手", exact: true }).click();
    await dragAssistant(page, -32);
    const saved = await rect(page);
    await page.reload();
    expect((await rect(page)).x).toBeCloseTo(saved.x, 0);
    await fixture(page, "window.canvasWorkbenchFixture.setActiveUserScope('canvas-window-b')");
    expect((await rect(page)).x).toBeGreaterThan(saved.x + 20);
    expect(await page.locator(".is-docked").count()).toBe(1);
    await fixture(page, "window.canvasWorkbenchFixture.setActiveUserScope('canvas-window-a')");
    expect(await page.locator(".is-floating").count()).toBe(1);
    expect((await rect(page)).x).toBeCloseTo(saved.x, 0);
    await page.setViewportSize({ width: 1100, height: 640 });
    await page.waitForFunction(() => { const box = document.querySelector("aside.canvas-assistant-sidebar")?.getBoundingClientRect(); return box && box.right <= innerWidth && box.bottom <= innerHeight; });
    const smaller = await rect(page);
    expect(smaller.x).toBeGreaterThanOrEqual(0);
    expect(smaller.y).toBeGreaterThanOrEqual(48);
    await page.getByLabel("创作草稿").fill("窄屏继续");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".canvas-assistant-drawer").waitFor();
    expect(await page.getByLabel("创作草稿").inputValue()).toBe("窄屏继续");
    expect(await page.locator(".canvas-assistant-mobile").evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: resolve(outputDir, "assistant-mobile-dark.png"), fullPage: true, animations: "disabled" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator(windowSelector).waitFor();
    expect(await page.getByLabel("创作草稿").inputValue()).toBe("窄屏继续");
    await page.close();
});

test("节点铅笔可发现、单击编辑并保存，只读状态禁止编辑", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    await page.goto(`${server.url}?nodes&empty&light`);
    const pencil = page.locator(".canvas-node-title-edit-icon");
    expect(await pencil.isVisible()).toBe(true);
    await page.getByRole("button", { name: "编辑节点名称：故事梗概", exact: true }).click();
    await page.getByRole("textbox", { name: "节点名称", exact: true }).fill("新的故事");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "编辑节点名称：新的故事", exact: true }).waitFor();
    expect(await page.locator(".canvas-node-shell").evaluate(element => parseFloat(getComputedStyle(element).transitionDuration))).toBeLessThanOrEqual(0.001);
    await page.screenshot({ path: resolve(outputDir, "selected-node-light.png"), fullPage: true, animations: "disabled" });
    await page.goto(`${server.url}?nodes&empty&readonly`);
    expect(await page.getByRole("button", { name: /编辑节点名称/ }).count()).toBe(0);
    await page.close();
});

test("助手浮窗覆盖添加节点菜单，空画布提示固定在画布中央", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${server.url}?chrome`);
    await page.locator("[data-canvas-grid-layer]").waitFor();
    expect(await page.locator(".canvas-main-toolbar").isVisible()).toBe(true);
    await page.getByRole("button", { name: "浮动画布助手", exact: true }).click();
    const floatingViewport = await page.locator("[data-canvas-viewport]").boundingBox();
    expect(floatingViewport!.width).toBe(1440);
    const hintLocator = page.locator(".canvas-freeform-empty-hint");
    const hint = (await hintLocator.boundingBox())!;
    const hintCenter = { x: hint.x + hint.width / 2, y: hint.y + hint.height / 2 };
    expect(hintCenter.x).toBeCloseTo(floatingViewport!.x + floatingViewport!.width / 2, 0);
    expect(hintCenter.y).toBeCloseTo(floatingViewport!.y + floatingViewport!.height / 2, 0);
    const chromeLayout = await page.evaluate(() => {
        const cluster = document.querySelector<HTMLElement>(".canvas-topbar-project-cluster");
        const titleBlock = document.querySelector<HTMLElement>(".canvas-topbar-title-block");
        const composer = document.querySelector<HTMLElement>(".canvas-assistant-composer");
        const footer = composer?.querySelector<HTMLElement>(".canvas-assistant-composer-footer");
        const settings = composer?.querySelector<HTMLElement>(".canvas-assistant-composer-settings");
        return {
            clusterWrap: cluster ? getComputedStyle(cluster).flexWrap : null,
            titleDirection: titleBlock ? getComputedStyle(titleBlock).flexDirection : null,
            composerDirection: composer ? getComputedStyle(composer).flexDirection : null,
            footerWrap: footer ? getComputedStyle(footer).flexWrap : null,
            settingsWrap: settings ? getComputedStyle(settings).flexWrap : null,
        };
    });
    expect(chromeLayout.clusterWrap).toBe("nowrap");
    expect(chromeLayout.titleDirection).toBe("row");
    expect(chromeLayout.composerDirection).toBe("column");
    expect(chromeLayout.footerWrap).toBe("nowrap");
    expect(chromeLayout.settingsWrap).toBe("nowrap");
    await page.screenshot({ path: resolve(outputDir, "workbench-floating-dark.png"), fullPage: true, animations: "disabled" });
    await page.getByRole("button", { name: "素材库", exact: true }).click();
    await page.locator("#canvas-side-panel").waitFor();
    const before = await fixture(page, "window.canvasWorkbenchFixture.getViewport()");
    await page.locator("#canvas-side-panel").hover();
    await page.mouse.wheel(0, 180);
    await page.getByLabel("创作草稿").hover();
    await page.mouse.wheel(0, 180);
    expect(await fixture(page, "window.canvasWorkbenchFixture.getViewport()")).toEqual(before);
    await page.screenshot({ path: resolve(outputDir, "workbench-assets-dark.png"), fullPage: true, animations: "disabled" });
    await page.getByRole("button", { name: "关闭资产面板", exact: true }).click();
    await page.mouse.dblclick(hintCenter.x, hintCenter.y);
    const menu = page.locator(".canvas-create-menu-surface");
    await menu.waitFor();
    const menuBox = (await menu.boundingBox())!;
    const overlap = { x: menuBox.x + menuBox.width / 2, y: menuBox.y + 40 };
    expect(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest(".canvas-create-menu-surface")), overlap)).toBe(true);
    await fixture(page, "window.canvasWorkbenchFixture.setAssistantRect({ x: 550, y: 100, width: 500, height: 660 })");
    await page.waitForFunction(() => document.querySelector("aside.canvas-assistant-sidebar")?.getBoundingClientRect().left === 550);
    expect(await hintLocator.boundingBox()).toEqual(hint);
    expect(await menu.isVisible()).toBe(true);
    expect(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest("aside.canvas-assistant-sidebar")), overlap)).toBe(true);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "停靠画布助手", exact: true }).click();
    const dockedViewport = await page.locator("[data-canvas-viewport]").boundingBox();
    expect(dockedViewport!.width).toBeCloseTo(1440 - (await rect(page)).width, 0);
    await fixture(page, "window.canvasWorkbenchFixture.setTheme('light')");
    await page.screenshot({ path: resolve(outputDir, "workbench-docked-light.png"), fullPage: true, animations: "disabled" });
    const geometry = await page.evaluate(() => Object.fromEntries(["[data-canvas-viewport]", ".canvas-main-toolbar", ".canvas-assistant-sidebar", ".canvas-freeform-empty-hint"].map(selector => { const box = document.querySelector(selector)!.getBoundingClientRect(); return [selector, { x: box.x, y: box.y, width: box.width, height: box.height }]; })));
    writeFileSync(resolve(outputDir, "workbench-geometry.json"), JSON.stringify({ viewport: { width: 1440, height: 900 }, fixture: "实际 UI 组件组合；不含业务 API 和模型", geometry }, null, 2));
    expect(errors).toEqual([]);
    await page.close();
});

test("宽窄屏图片工具栏可操作，底部工具栏避让缩放控件", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${server.url}?chrome&empty&image`);
    const status = page.getByLabel("已执行命令");
    await page.getByRole("button", { name: "打开画布版本记录", exact: true }).click();
    expect(await status.textContent()).toBe("canvas-versions");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => {
        const toolbar = document.querySelector(".canvas-node-toolbar")?.getBoundingClientRect();
        if (!toolbar || toolbar.width === 0 || toolbar.left < 0 || toolbar.right > innerWidth) return false;
        const dock = document.querySelector(".canvas-main-toolbar")?.getBoundingClientRect();
        const view = document.querySelector(".canvas-view-controls")?.getBoundingClientRect();
        return dock && view && (view.bottom <= dock.top || view.right <= dock.left);
    }, undefined, { timeout: 5000 });
    const moreButton = page.getByRole("button", { name: "更多图片操作", exact: true });
    expect((await moreButton.boundingBox())?.width).toBeGreaterThanOrEqual(32);
    await moreButton.click();
    await page.getByRole("menuitem", { name: "节点信息", exact: true }).waitFor();
    expect(await page.getByRole("menuitem", { name: "生成设置", exact: true }).count()).toBe(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "创意预设", exact: true }).click();
    const fourView = page.getByRole("menuitem", { name: /角色四视图/ });
    await fourView.waitFor();
    expect(await page.locator(".canvas-image-creative-preset-menu .ant-dropdown-menu").evaluate(element => getComputedStyle(element).gridTemplateColumns.split(" ").length)).toBe(1);
    await fourView.click();
    await fourView.waitFor({ state: "hidden" });
    expect(await status.textContent()).toBe("characterFourView");
    await page.screenshot({ path: resolve(outputDir, "image-toolbar-narrow-dark.png"), animations: "disabled" });

    await page.getByRole("button", { name: "工具", exact: true }).click();
    const splitMenuItem = page.getByRole("menuitem", { name: "宫格切分", exact: true });
    await splitMenuItem.click();
    const picker = page.getByRole("dialog", { name: "宫格切分", exact: true });
    await picker.getByRole("button", { name: "返回工具", exact: true }).click();
    await splitMenuItem.waitFor();
    await splitMenuItem.click();
    await picker.getByRole("button", { name: "自定义", exact: true }).click({ timeout: 5000 });
    await page.waitForFunction(() => {
        const bounds = document.querySelector(".canvas-grid-split-picker")?.getBoundingClientRect();
        return bounds && bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth;
    }, undefined, { timeout: 5000 });
    const pickerBounds = await picker.boundingBox();
    expect(pickerBounds?.x).toBeGreaterThanOrEqual(0);
    expect(pickerBounds!.x + pickerBounds!.width).toBeLessThanOrEqual(390);
    await picker.getByRole("button", { name: "3 × 2", exact: true }).click({ timeout: 5000 });
    expect(await status.textContent()).toBe("2x3");
    expect(errors).toEqual([]);
    await page.close();
});

test("图片生成面板提供风格和创意预设，21% 缩放可操作左右连接点", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
    page.setDefaultTimeout(5_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${server.url}?chrome&empty&image&composer`);
    const status = page.getByLabel("已执行命令");
    const panel = page.locator(".canvas-generation-panel");
    const styleButton = panel.getByRole("button", { name: "选择画布风格" });
    const panelBounds = (await panel.boundingBox())!;
    const styleBounds = (await styleButton.boundingBox())!;
    expect(styleBounds.x).toBeGreaterThan(panelBounds.x + panelBounds.width / 2);
    expect(await panel.evaluate(element => parseFloat(getComputedStyle(element).paddingTop))).toBeGreaterThanOrEqual(16);
    await styleButton.click();
    expect(await status.textContent()).toBe("canvas-style");
    await page.mouse.move(30, 130);
    await page.screenshot({ path: resolve(outputDir, "image-composer-dark.png"), animations: "disabled" });
    const presetButton = page.getByRole("button", { name: "创意预设", exact: true });
    expect(await presetButton.count()).toBe(1);
    await presetButton.click();
    const fourView = page.getByRole("menuitem", { name: /角色四视图/ });
    await fourView.waitFor();
    expect(await fourView.locator("[aria-description]").getAttribute("title")).toContain("16:9");
    expect(await page.locator(".canvas-image-creative-preset-menu .ant-dropdown-menu").evaluate(element => getComputedStyle(element).gridTemplateColumns.split(" ").length)).toBe(2);
    await page.screenshot({ path: resolve(outputDir, "image-presets-dark.png"), animations: "disabled" });
    await fourView.click();
    expect(await status.textContent()).toBe("characterFourView");
    await fourView.waitFor({ state: "hidden" });

    await fixture(page, "window.canvasWorkbenchFixture.setViewport({x: 180, y: 190, k: 0.21})");
    for (const [side, title, choice, type] of [["left", "添加上游引用", "图片", "image"], ["right", "从此节点继续", "视频", "video"]] as const) {
        const railSelector = `[data-canvas-connection-rail="${side}"]`;
        const rail = page.locator(railSelector);
        const glyph = await rail.locator("svg").boundingBox();
        expect(glyph?.width).toBeGreaterThanOrEqual(19.9);
        expect((await rail.boundingBox())?.width).toBeGreaterThanOrEqual(35.9);
        await rail.hover();
        await page.waitForFunction(selector => (document.querySelector(selector)?.getBoundingClientRect().width ?? 0) > 21, `${railSelector} svg`);
        await rail.click();
        const connectionMenu = page.getByRole("group", { name: title, exact: true });
        await connectionMenu.waitFor();
        expect(await rail.getAttribute("aria-expanded")).toBe("true");
        expect((await connectionMenu.boundingBox())!.x).toBeGreaterThan((await rail.boundingBox())!.x);
        await connectionMenu.getByRole("button", { name: choice, exact: true }).click();
        await connectionMenu.waitFor({ state: "hidden" });
        expect(await status.textContent()).toBe(type);
        await rail.focus();
        await page.keyboard.press("Enter");
        await connectionMenu.waitFor();
        const firstEnabledChoice = connectionMenu.locator("button:enabled").first();
        expect(await firstEnabledChoice.evaluate(element => document.activeElement === element)).toBe(true);
        if (side === "right") await page.screenshot({ path: resolve(outputDir, "image-connection-21-dark.png"), animations: "disabled" });
        await page.keyboard.press("Escape");
        await connectionMenu.waitFor({ state: "hidden" });
        expect(await rail.getAttribute("aria-expanded")).toBe("false");
        expect(await rail.evaluate(element => document.activeElement === element)).toBe(true);
    }
    expect(errors).toEqual([]);
    await page.close();
});

test("空图片节点可以上传参考图和预设源图", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5_000);
    try {
        await page.goto(`${server.url}?chrome&empty&blank-image&composer`);
        const base64 = await page.evaluate(() => document.createElement("canvas").toDataURL("image/png").split(",")[1]);
        const file = { name: "canvas-reference.png", mimeType: "image/png", buffer: Buffer.from(base64, "base64") };
        const status = page.getByLabel("已执行命令");

        await page.getByRole("button", { name: "添加参考素材", exact: true }).click();
        const [referenceChooser] = await Promise.all([
            page.waitForEvent("filechooser"),
            page.getByRole("button", { name: "上传参考图", exact: true }).click(),
        ]);
        await referenceChooser.setFiles(file);
        await status.filter({ hasText: "reference-uploaded" }).waitFor();

        const preset = page.getByRole("button", { name: "创意预设", exact: true });
        await preset.click();
        const [sourceChooser] = await Promise.all([
            page.waitForEvent("filechooser"),
            page.getByRole("menuitem", { name: /上传图片/ }).click(),
        ]);
        await sourceChooser.setFiles(file);
        await page.getByRole("menuitem", { name: /上传图片/ }).waitFor({ state: "hidden" });
        await page.getByText("空图片节点", { exact: true }).waitFor({ state: "hidden" });

        await preset.click();
        await page.getByRole("menuitem", { name: /角色四视图/ }).click();
        expect(await status.textContent()).toBe("characterFourView");
    } finally {
        await page.close();
    }
});

test("版本大图关闭后可以继续浏览和采用其他版本", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5_000);
    await page.goto(`${server.url}?chrome&empty&image&versions`);
    const dialog = page.getByRole("dialog", { name: /版本历史/ });
    const enlarge = dialog.getByRole("button", { name: "放大查看 V1", exact: true });
    const originalSrc = await dialog.getByRole("img", { name: "V1", exact: true }).getAttribute("src");
    await enlarge.click();
    const preview = page.locator(".ant-image-preview-img");
    await preview.waitFor();
    expect(await preview.getAttribute("src")).toBe(originalSrc);
    await page.keyboard.press("Escape");
    await preview.waitFor({ state: "hidden" });
    expect(await dialog.isVisible()).toBe(true);
    await dialog.getByRole("option", { name: /V2/ }).click();
    await dialog.getByRole("button", { name: "放大查看 V2", exact: true }).waitFor();
    await page.screenshot({ path: resolve(outputDir, "image-versions-dark.png"), animations: "disabled" });
    await dialog.getByRole("button", { name: "切换到 V2", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    await page.close();
});
