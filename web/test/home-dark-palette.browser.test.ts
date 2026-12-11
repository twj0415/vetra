import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";

const globalsCss = await Bun.file(new URL("../src/styles/globals.css", import.meta.url)).text();
const workspaceCss = await Bun.file(new URL("../src/styles/workspace-product.css", import.meta.url)).text();

let browser: Browser;
let page: Page;

beforeAll(async () => {
    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ headless: true, executablePath });
    page = await browser.newPage();
}, 30_000);

afterAll(async () => {
    await browser?.close();
}, 30_000);

async function readPalette({ dark, width = 1440 }: { dark: boolean; width?: number }) {
    await page.setViewportSize({ width, height: 900 });
    await page.setContent(`
        <html class="${dark ? "dark" : ""}"><head><style>${globalsCss}\n${workspaceCss}</style></head>
        <body><div class="app-user-workspace app-product-workspace">
            <div class="app-workspace-shell">
                <aside class="app-workspace-sidebar"><div class="app-workspace-sidebar-nav"></div><div class="app-workspace-sidebar-footer"></div></aside>
                <div class="app-workspace-stage"><main>
                    <div class="project-library-card"></div><div class="canvas-create-project-card"></div><div class="workspace-folder-cover"></div>
                    <div class="assets-library-page"><div class="canvas-library-frame"></div><div class="workspace-expandable-search-input"></div></div>
                    <div class="settings-page"><div class="settings-library-frame"><div class="settings-channel"></div></div></div>
                </main></div>
            </div>
        </div></body></html>
    `);
    return page.evaluate(() => {
        const background = (selector: string) => getComputedStyle(document.querySelector(selector)!).backgroundColor;
        return {
            stage: background(".app-workspace-stage"),
            sidebar: background(".app-workspace-sidebar"),
            sidebarNav: background(".app-workspace-sidebar-nav"),
            sidebarFooter: background(".app-workspace-sidebar-footer"),
            projectCard: background(".project-library-card"),
            projectCreateCard: background(".canvas-create-project-card"),
            assetFrame: background(".assets-library-page .canvas-library-frame"),
            modelFrame: background(".settings-library-frame"),
            modelChannel: background(".settings-channel"),
        };
    });
}

test("dark workspace keeps projects, assets and model settings on one near-black palette", async () => {
    const expected = {
        stage: "rgb(16, 16, 16)",
        sidebar: "rgb(22, 22, 22)",
        sidebarNav: "rgb(22, 22, 22)",
        sidebarFooter: "rgb(22, 22, 22)",
        projectCard: "rgb(23, 23, 23)",
        projectCreateCard: "rgb(32, 32, 32)",
        assetFrame: "rgb(22, 22, 22)",
        modelFrame: "rgb(22, 22, 22)",
        modelChannel: "rgb(22, 22, 22)",
    };
    for (const width of [1440, 840]) {
        expect(await readPalette({ dark: true, width })).toEqual(expected);
    }
    const lightHome = await readPalette({ dark: false });
    expect(lightHome.stage).toBe("rgb(248, 248, 250)");
});

test("dark project folder and asset search do not keep the brighter gray fills", async () => {
    await readPalette({ dark: true });
    const colors = await page.evaluate(() => ({
        folder: getComputedStyle(document.querySelector(".workspace-folder-cover")!).backgroundColor,
        search: getComputedStyle(document.querySelector(".workspace-expandable-search-input")!).backgroundColor,
    }));
    const folderSurface = colors.folder.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
    expect(folderSurface).not.toBeNull();
    expect(Number(folderSurface![1])).toBeLessThanOrEqual(48);
    expect(colors.search).toBe("rgb(32, 32, 32)");
});
