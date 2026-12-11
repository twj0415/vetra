import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { productCss } from "./fixtures/product-css";

let browser: Browser;
let page: Page;

beforeAll(async () => {
    const executablePath = [
        process.env.CHROME_PATH,
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ headless: true, executablePath });
    page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    const css = await productCss();
    await page.setContent(`<!doctype html>
        <html><head><style>${css}
            body { display: flex; gap: 24px; padding: 24px; }
            .scroll-test { width: 160px; height: 160px; overflow: auto; }
            .scroll-test-content { width: 320px; height: 320px; }
        </style></head><body>
            <div id="scroll" class="scroll-test"><div class="scroll-test-content"></div></div>
            <div id="hidden" class="scroll-test hide-scrollbar"><div class="scroll-test-content"></div></div>
            <div class="storyboard-header-gutter" style="width:100px;height:100px"></div>
        </body></html>`);
}, 30_000);

afterAll(async () => {
    await browser?.close();
}, 30_000);

test("global scrollbar is slim by default and grows slightly on hover without shifting the gutter", async () => {
    const scroll = page.locator("#scroll");
    const initial = await scroll.evaluate(element => {
        const bar = getComputedStyle(element, "::-webkit-scrollbar");
        const thumb = getComputedStyle(element, "::-webkit-scrollbar-thumb");
        return {
            size: bar.width,
            inset: thumb.borderTopWidth,
            color: thumb.backgroundColor,
            scrollsVertically: element.scrollHeight > element.clientHeight,
            scrollsHorizontally: element.scrollWidth > element.clientWidth,
            clientWidth: element.clientWidth,
        };
    });

    expect(initial.size).toBe("10px");
    expect(initial.inset).toBe("3px");
    expect(initial.scrollsVertically).toBe(true);
    expect(initial.scrollsHorizontally).toBe(true);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#scroll" });
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
    const hovered = await scroll.evaluate(element => ({
        inset: getComputedStyle(element, "::-webkit-scrollbar-thumb").borderTopWidth,
        color: getComputedStyle(element, "::-webkit-scrollbar-thumb").backgroundColor,
        clientWidth: element.clientWidth,
    }));

    expect(hovered.inset).toBe("2px");
    expect(hovered.color).not.toBe(initial.color);
    expect(hovered.clientWidth).toBe(initial.clientWidth);
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });

    const exceptions = await page.evaluate(() => ({
        hidden: getComputedStyle(document.querySelector("#hidden")!, "::-webkit-scrollbar").display,
        headerThumb: getComputedStyle(document.querySelector(".storyboard-header-gutter")!, "::-webkit-scrollbar-thumb").backgroundColor,
    }));
    expect(exceptions.hidden).toBe("none");
    expect(exceptions.headerThumb).toBe("rgba(0, 0, 0, 0)");
});

test("global scrollbar color follows the light and dark foreground tokens", async () => {
    const color = async () => page.locator("#scroll").evaluate(element => getComputedStyle(element, "::-webkit-scrollbar-thumb").backgroundColor);

    await page.locator("html").evaluate(element => element.classList.remove("dark"));
    const light = await color();
    await page.locator("html").evaluate(element => element.classList.add("dark"));
    const dark = await color();

    expect(light).not.toBe(dark);
});
