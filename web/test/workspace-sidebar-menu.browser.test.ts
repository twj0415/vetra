import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { productCss } from "./fixtures/product-css";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
const screenshotDir = import.meta.dir + "/../../.local/cache/workspace-sidebar-menu";

beforeAll(async () => {
    const stubs: Record<string, string> = {
        "@/hooks/use-desktop-update": `export function useDesktopUpdate(){
            const mode=new URLSearchParams(location.search).get('update')||'available';
            const runtime=mode==='browser'?'browser':'desktop';
            const downloading=mode==='downloading';
            const state={status:mode==='browser'?'disabled':mode,currentVersion:'1.7.20',latestVersion:['available','downloading'].includes(mode)?'1.7.23':'',downloadedBytes:downloading?10:0,totalBytes:downloading?100:0,phase:downloading?'downloading':undefined,error:mode==='error'?'桌面更新组件尚未就绪，请重启应用后重试。':''};
            return {state,snapshot:{state,runtime,persistBusy:false,actionBusy:false},runtime,persistBusy:false,actionBusy:false,canForceInstall:false,check:async()=>{},retry:async()=>{window.sidebarFixture.updateChecks++;},downloadAndInstall:async()=>{window.sidebarFixture.updateChecks++;}};
        }`,
        "@/pages/settings/diagnostics-panel": 'export default function DiagnosticsPanel(){return null}',
        "@/lib/workspace-route-modules": 'export function preloadWorkspaceRoute(){}',
    };
    const build = await Bun.build({ entrypoints: [import.meta.dir + "/fixtures/workspace-sidebar-menu-harness.tsx"], target: "browser", define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"', __APP_VERSION__: '"1.7.20"', __VETRA_HEAVY_MEDIA_ENABLED__: "false" }, plugins: [{ name: "sidebar-fixture", setup(builder) {
        builder.onResolve({ filter: /^@\// }, args => args.path in stubs ? { path: args.path, namespace: "stub" } : { path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) });
        builder.onLoad({ filter: /.*/, namespace: "stub" }, args => ({ contents: stubs[args.path], loader: "tsx" }));
    } }] });
    if (!build.success) throw Error(build.logs.join("\n"));
    const script = await build.outputs.find(file => file.path.endsWith(".js"))!.text();
    const css = (await build.outputs.find(file => file.path.endsWith(".css"))?.text() || "") + await productCss();
    server = Bun.serve({ port: 0, fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/app.js") return new Response(script, { headers: { "Content-Type": "text/javascript" } });
        if (path === "/style.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
        if (path === "/logo.svg") return new Response(Bun.file(import.meta.dir + "/../public/logo.svg"), { headers: { "Content-Type": "image/svg+xml" } });
        return new Response('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/app.js"></script>', { headers: { "Content-Type": "text/html" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ executablePath, headless: true, args: ["--disable-gpu"] });
    mkdirSync(screenshotDir, { recursive: true });
}, 60000);

afterAll(async () => { await browser?.close(); server?.stop(true); });

for (const width of [390, 1440]) for (const dark of [false, true]) for (const collapsed of [false, true]) test(`sidebar footer menu ${width} dark=${dark} collapsed=${collapsed}`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 700 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
        await page.goto(server.url + `?${dark ? "dark&" : ""}${collapsed ? "collapsed" : ""}`);
        const trigger = page.getByRole("button", { name: /^设置与帮助/ });
        const triggerBounds = (await trigger.boundingBox())!;
        expect(triggerBounds.y + triggerBounds.height).toBeGreaterThan(650);
        expect(await page.locator('.app-workspace-sidebar [data-nav-id="settings"]').count()).toBe(0);
        expect(await page.locator(".app-workspace-sidebar-footer button:visible").count()).toBe(collapsed ? 1 : 3);
        const panel = page.getByRole("group", { name: "设置与帮助", exact: true });
        const footer = page.locator(".app-workspace-sidebar-footer");
        const version = footer.getByRole("button", { name: /当前版本.*查看更新日志/, includeHidden: true });
        const update = footer.getByRole("button", { name: /下载并安装更新/, includeHidden: true });
        expect(await panel.count()).toBe(0);
        expect(await version.isVisible()).toBe(!collapsed);
        expect(await version.evaluate(element => element.closest(".app-workspace-sidebar-menu-panel") === null)).toBe(true);
        if (!collapsed) {
            const versionBounds = (await version.boundingBox())!;
            const updateBounds = (await update.boundingBox())!;
            const menuBounds = (await footer.locator(".app-workspace-sidebar-menu").boundingBox())!;
            expect(Math.abs(triggerBounds.y + triggerBounds.height / 2 - versionBounds.y - versionBounds.height / 2)).toBeLessThan(2);
            expect(versionBounds.x).toBeGreaterThanOrEqual(triggerBounds.x + triggerBounds.width);
            expect(updateBounds.x).toBeGreaterThanOrEqual(versionBounds.x + versionBounds.width);
            expect(Math.abs(updateBounds.x + updateBounds.width - menuBounds.x - menuBounds.width)).toBeLessThan(2);
        }
        await trigger.hover();
        await panel.waitFor();
        expect(await trigger.getAttribute("title")).toBeNull();
        expect(await panel.locator("[title]").count()).toBe(0);
        expect(await panel.evaluate(element => element.contains(document.activeElement))).toBe(false);
        await page.waitForFunction(() => {
            const panel = document.querySelector(".app-workspace-sidebar-menu-popover");
            const trigger = document.querySelector(".app-workspace-sidebar-menu-trigger");
            return panel && trigger && panel.getBoundingClientRect().bottom < trigger.getBoundingClientRect().top;
        });
        const hoverBounds = (await page.locator(".app-workspace-sidebar-menu-popover").boundingBox())!;
        expect(hoverBounds.width).toBeLessThanOrEqual(210);
        expect(hoverBounds.height).toBeLessThanOrEqual(110);
        expect(await panel.locator(".app-workspace-sidebar-menu-heading, .app-workspace-sidebar-menu-divider").count()).toBe(0);
        expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
        await page.mouse.move(triggerBounds.x + triggerBounds.width / 2, (hoverBounds.y + hoverBounds.height + triggerBounds.y) / 2);
        await page.waitForTimeout(70);
        expect(await panel.isVisible()).toBe(true);
        await panel.getByRole("link", { name: "设置", exact: true }).hover();
        await page.waitForTimeout(200);
        expect(await panel.isVisible()).toBe(true);
        expect(await panel.locator(".app-workspace-update-version, .app-workspace-update-action").count()).toBe(0);
        if (!collapsed) {
            await version.hover();
            await page.waitForTimeout(250);
            await panel.waitFor({ state: "hidden" });
            await trigger.hover();
            await panel.waitFor();
            await update.hover();
            await page.waitForTimeout(250);
            await panel.waitFor({ state: "hidden" });
            await trigger.hover();
            await panel.waitFor();
        }
        await page.screenshot({ path: `${screenshotDir}/${width}-${dark}-${collapsed}.png` });
        if (width === 1440 && !collapsed) await page.locator(".app-workspace-sidebar-menu-popover").screenshot({ path: `${screenshotDir}/menu-${dark ? "dark" : "light"}.png` });
        await page.mouse.move(width - 10, 10);
        await panel.waitFor({ state: "hidden" });
        expect(await trigger.getAttribute("aria-expanded")).toBe("false");
        await trigger.focus();
        await trigger.press("Enter");
        await panel.waitFor();
        await page.waitForFunction(() => {
            const panel = document.querySelector(".app-workspace-sidebar-menu-panel");
            const trigger = document.querySelector(".app-workspace-sidebar-menu-trigger");
            return panel && trigger && panel.getBoundingClientRect().left >= 0 && panel.getBoundingClientRect().bottom < trigger.getBoundingClientRect().top;
        });
        await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "设置");
        const bounds = (await panel.boundingBox())!;
        expect(bounds.y + bounds.height).toBeLessThan(triggerBounds.y);
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
        await page.getByRole("link", { name: "设置", exact: true }).press("ArrowDown");
        const theme = panel.getByRole("button", { name: dark ? "切换到浅色模式" : "切换到深色模式" });
        expect(await theme.evaluate(element => element === document.activeElement)).toBe(true);
        await theme.press("Enter");
        expect(await page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(!dark);
        await panel.getByRole("button", { name: dark ? "切换到深色模式" : "切换到浅色模式" }).click();
        await page.mouse.move(width - 10, 10);
        await panel.waitFor({ state: "hidden" });
        await trigger.hover();
        await panel.waitFor();
        if (!collapsed) {
            await update.click();
            expect(await page.evaluate(() => (window as any).sidebarFixture.updateChecks)).toBe(1);
        }
        await trigger.hover();
        await panel.waitFor();
        await trigger.press("ArrowDown");
        await panel.getByRole("link", { name: "设置", exact: true }).focus();
        await panel.getByRole("link", { name: "设置", exact: true }).press("Escape");
        expect(await trigger.getAttribute("aria-expanded")).toBe("false");
        expect(await trigger.evaluate(element => element === document.activeElement)).toBe(true);
        await trigger.click();
        await panel.getByRole("link", { name: "设置", exact: true }).click();
        await page.waitForFunction(() => document.querySelector('[aria-label="当前页面"]')?.textContent === "/settings");
        expect(await page.getByLabel("当前页面").textContent()).toBe("/settings");
        expect(await trigger.getAttribute("aria-expanded")).toBe("false");
        expect(errors).toEqual([]);
    } catch (error) {
        throw new Error(`${String(error)}\n页面错误：${errors.join("\n")}\n页面内容：${(await page.locator("body").innerText()).slice(0, 600)}`);
    } finally { await page.close(); }
}, 30000);

test("external version opens changelog without opening the footer menu", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    try {
        await page.goto(server.url + "?dark");
        const trigger = page.getByRole("button", { name: /^设置与帮助/ });
        await page.getByRole("button", { name: /当前版本.*查看更新日志/ }).click();
        expect(await trigger.getAttribute("aria-expanded")).toBe("false");
        const dialog = page.getByRole("dialog", { name: /更新日志/ });
        await dialog.waitFor();
        await dialog.locator(".app-changelog-heading").click();
        expect(await dialog.isVisible()).toBe(true);
        await page.getByRole("button", { name: /关闭|Close/ }).click();
        await dialog.waitFor({ state: "hidden" });
        await trigger.press("Escape");
        await trigger.click();
        await page.getByText("创作工作区", { exact: true }).click();
        expect(await trigger.getAttribute("aria-expanded")).toBe("false");
    } finally { await page.close(); }
}, 15000);

for (const mode of ["idle", "browser", "disabled", "error"]) test(`sidebar version without an available update: ${mode}`, async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    try {
        await page.goto(server.url + `?update=${mode}`);
        const footer = page.locator(".app-workspace-sidebar-footer");
        const version = footer.getByRole("button", { name: /当前版本.*查看更新日志/ });
        expect(await version.isVisible()).toBe(mode !== "error");
        if (mode !== "error") {
            expect(await version.textContent()).toBe(mode === "disabled" ? "开发版" : "v1.7.20");
            expect(await version.getAttribute("aria-label")).toContain("1.7.20");
            await version.hover();
            await page.waitForTimeout(250);
            expect(await page.getByRole("group", { name: "更新详情", exact: true }).count()).toBe(0);
        }
        expect(await footer.locator(".app-workspace-update-action").count()).toBe(0);
        await page.getByRole("button", { name: /^设置与帮助/ }).hover();
        const panel = page.getByRole("group", { name: "设置与帮助", exact: true });
        await panel.waitFor();
        expect(await panel.locator(".app-workspace-update-version").count()).toBe(0);
        expect(await panel.locator(".app-workspace-update-action").count()).toBe(0);
        expect(await panel.getByText("自动更新仅桌面端可用", { exact: true }).count()).toBe(0);
        expect(await panel.getByText("此安装包未启用自动更新", { exact: true }).count()).toBe(0);
        if (mode === "disabled") {
            expect(await panel.locator(".app-workspace-update-status").count()).toBe(0);
            await page.locator(".app-workspace-sidebar-menu-popover").screenshot({ path: `${screenshotDir}/menu-development.png` });
            await page.screenshot({ path: `${screenshotDir}/development-external.png` });
            await version.click();
            await page.getByRole("dialog").waitFor();
        }
        if (mode === "error") {
            expect(await version.isVisible()).toBe(false);
            expect(await footer.getByText("更新失败", { exact: true }).isVisible()).toBe(true);
            expect(await footer.getByText("重试更新", { exact: true }).count()).toBe(1);
            expect(await footer.getByRole("button", { name: "更新失败排查", exact: true }).isVisible()).toBe(true);
            expect(await footer.getByRole("button", { name: "重试更新", exact: true }).isVisible()).toBe(true);
            expect(await panel.locator(".app-workspace-update-menu-status").count()).toBe(0);
            await footer.getByRole("button", { name: "重试更新", exact: true }).click();
            expect(await page.evaluate(() => (window as any).sidebarFixture.updateChecks)).toBe(1);
        }
    } finally { await page.close(); }
}, 15000);

for (const mode of ["checking", "downloading", "ready"]) test(`update status stays in the sidebar footer: ${mode}`, async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    try {
        await page.goto(server.url + `?update=${mode}`);
        const footer = page.locator(".app-workspace-sidebar-footer");
        const panel = page.getByRole("button", { name: /^设置与帮助/ });
        const status = footer.locator(".app-workspace-update-menu-status");
        await status.waitFor();
        expect(await status.isVisible()).toBe(true);
        expect(await footer.getByRole("button", { name: /当前版本.*查看更新日志/ }).count()).toBe(0);
        expect(await footer.locator(".app-workspace-update-action").count()).toBe(0);
        expect(await status.getByRole("progressbar").count()).toBe(mode === "ready" ? 0 : 1);
        if (mode === "downloading") {
            expect(await status.getByText("正在下载更新", { exact: true }).isVisible()).toBe(true);
            expect(await status.getByText("9%", { exact: true }).isVisible()).toBe(true);
            expect(await status.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("9");
            await page.screenshot({ path: `${screenshotDir}/update-downloading-desktop.png` });
            await page.setViewportSize({ width: 390, height: 800 });
            expect(await status.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
            await page.screenshot({ path: `${screenshotDir}/update-downloading-mobile.png` });
            await page.setViewportSize({ width: 1440, height: 800 });
            await status.hover();
            const details = page.getByRole("group", { name: "更新详情", exact: true });
            await details.waitFor();
            expect(await details.getByText("v1.7.20", { exact: true }).isVisible()).toBe(true);
            expect(await details.getByText("v1.7.23", { exact: true }).isVisible()).toBe(true);
            expect(await details.getByText("10 B / 100 B", { exact: true }).isVisible()).toBe(true);
            expect(await details.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("9");
            expect(await status.getByRole("progressbar").getAttribute("tabindex")).toBeNull();
            expect(await status.getByRole("progressbar").evaluate(element => getComputedStyle(element).outlineStyle)).toBe("none");
            await page.screenshot({ path: `${screenshotDir}/update-downloading-popover-light.png`, clip: { x: 0, y: 480, width: 400, height: 320 } });
        }
        if (mode === "ready") {
            expect(await status.getByText("更新包已下载", { exact: true }).isVisible()).toBe(true);
            await status.getByRole("button", { name: "安装更新", exact: true }).click();
            expect(await page.evaluate(() => (window as any).sidebarFixture.updateChecks)).toBe(1);
        }
        await panel.hover();
        const settingsPanel = page.getByRole("group", { name: "设置与帮助", exact: true });
        await settingsPanel.waitFor();
        expect(await settingsPanel.locator(".app-workspace-update-menu-status, .app-workspace-update-action, .app-workspace-update-version").count()).toBe(0);
    } finally { await page.close(); }
}, 15000);

test("update details support hover and keyboard focus in the dark theme", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    try {
        await page.goto(server.url + "?dark&update=downloading");
        const trigger = page.locator(".app-workspace-update-details-trigger");
        const details = page.getByRole("group", { name: "更新详情", exact: true });
        await trigger.hover();
        await details.waitFor();
        expect(await details.getByText("当前版本", { exact: true }).isVisible()).toBe(true);
        expect(await details.getByText("最新版本", { exact: true }).isVisible()).toBe(true);
        expect(await details.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("9");
        await page.screenshot({ path: `${screenshotDir}/update-downloading-popover-dark.png`, clip: { x: 0, y: 480, width: 400, height: 320 } });
        await page.mouse.move(1400, 10);
        await details.waitFor({ state: "hidden" });
        await trigger.focus();
        await details.waitFor();
        expect(await trigger.evaluate(element => element === document.activeElement)).toBe(true);
        await page.setViewportSize({ width: 390, height: 800 });
        const bounds = (await details.boundingBox())!;
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
    } finally { await page.close(); }
}, 15000);
