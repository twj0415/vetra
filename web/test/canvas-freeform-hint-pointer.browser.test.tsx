import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";

import { CanvasFreeformEmptyState } from "@/components/canvas/canvas-empty-state";

let browser: Browser;
let page: Page;

beforeAll(async () => {
    const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ headless: true, executablePath });
    page = await browser.newPage({ viewport: { width: 900, height: 600 } });
}, 30_000);

afterAll(async () => {
    await browser?.close();
}, 30_000);

test("the freeform hint lets a double-click reach the canvas without selecting its text", async () => {
    const hint = renderToStaticMarkup(<CanvasFreeformEmptyState />);
    const styles = readFileSync(new URL("../src/pages/canvas/canvas-workbench.css", import.meta.url), "utf8");
    await page.setContent(`
        <style>
            .pointer-events-auto { pointer-events: auto; }
            :root { --z-toolbar: 20; --space-4: 16px; --space-2: 8px; --fs-body: 14px; }
            body { margin: 0; }
            #canvas { width: 900px; height: 600px; }
            ${styles}
        </style>
        <div id="canvas"></div><div id="empty-state">${hint}</div>
    `);
    const label = page.locator(".canvas-freeform-empty-hint");
    const box = await label.boundingBox();
    expect(box).not.toBeNull();
    await page.evaluate(() => {
        (window as Window & { canvasDoubleClicks?: number }).canvasDoubleClicks = 0;
        document.querySelector("#canvas")!.addEventListener("dblclick", () => {
            (window as Window & { canvasDoubleClicks?: number }).canvasDoubleClicks! += 1;
        });
    });
    await page.mouse.dblclick(box!.x + box!.width / 2, box!.y + box!.height / 2);
    expect(await page.evaluate(() => (window as Window & { canvasDoubleClicks?: number }).canvasDoubleClicks)).toBe(1);
    expect(await page.evaluate(() => window.getSelection()?.toString())).not.toContain("双击画布");
    expect(await page.getByRole("button", { name: "关闭连线提示" }).evaluate((button) => getComputedStyle(button).pointerEvents)).toBe("auto");
});
