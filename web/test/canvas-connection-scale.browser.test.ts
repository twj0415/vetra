import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";

let browser: Browser;
let script: string;
let worldStyles: string;

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/canvas-connection-scale-harness.tsx"],
        target: "browser",
        define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
        plugins: [{ name: "alias", setup(builder) {
            builder.onResolve({ filter: /^@\// }, (args) => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
        } }],
    });
    if (!build.success) throw new Error(build.logs.join("\n"));
    script = await build.outputs[0].text();
    // Use the production CSS transforms: SVG vector-effect alone does not cover HTML ancestors.
    const css = readFileSync(import.meta.dir + "/../src/styles/globals.css", "utf8");
    worldStyles = ["canvas-world-layer", "canvas-world-raster-layer"].map((name) => {
        const rule = css.match(new RegExp(`^    \\.${name} \\{[^}]+\\}`, "m"))?.[0];
        if (!rule) throw new Error(`Missing production rule: ${name}`);
        return rule;
    }).join("\n");
    const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ headless: true, executablePath });
}, 30_000);

afterAll(async () => { await browser?.close(); });

async function configure(page: Page, scale: number, theme: "light" | "dark", active = false, draft = false) {
    await page.evaluate(({ scale, theme, active, draft }) => {
        (window as any).connectionFixture.configure(scale, theme, active, draft);
    }, { scale, theme, active, draft });
}

async function paintedWidth(page: Page, color: number, ratio: number) {
    const png = await page.screenshot({ clip: { x: 90, y: 94, width: 20, height: 12 } });
    return page.evaluate(async ({ base64, color, ratio }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${base64}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, image.width, image.height);
        let coverage = 0;
        for (let i = 0; i < data.length; i += 4) coverage += data[i] / (color * 0.8);
        return coverage / image.height / ratio;
    }, { base64: png.toString("base64"), color, ratio });
}

for (const ratio of [1, 2]) test(`connection keeps reference screen width during committed and live zoom (DPR ${ratio})`, async () => {
    const page = await browser.newPage({ viewport: { width: 400, height: 300 }, deviceScaleFactor: ratio });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
        await page.route("https://vetra.test/**", (route) => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
        await page.goto("https://vetra.test/");
        await page.addStyleTag({ content: `body { margin: 0; } #root, [data-canvas-viewport] { position: relative; width: 400px; height: 300px; overflow: hidden; } [data-canvas-viewport] { background: black !important; } .absolute { position: absolute; } .origin-top-left { transform-origin: 0 0; } .overflow-visible { overflow: visible; } .pointer-events-none { pointer-events: none; } ${worldStyles}` });
        await page.addScriptTag({ content: script });
        await page.waitForFunction(() => Boolean((window as any).connectionFixture));

        for (const theme of ["dark", "light"] as const) {
            const color = theme === "dark" ? "#86909c" : "#a3a3a3";
            const red = Number.parseInt(color.slice(1, 3), 16);
            for (const scale of [0.1, 0.25, 0.5, 1, 2]) {
                await configure(page, scale, theme);
                expect(await page.locator('[data-canvas-connection-id="line"] > path').nth(1).getAttribute("stroke")).toBe(color);
                expect(await paintedWidth(page, red, ratio)).toBeCloseTo(1.4, 1);
                await configure(page, 1, theme);
                await page.evaluate((scale) => (window as any).connectionFixture.preview(scale), scale);
                expect(await paintedWidth(page, red, ratio)).toBeCloseTo(1.4, 1);
            }
        }

        for (const scale of [0.1, 0.25, 0.5, 1, 2]) {
            await configure(page, 1, "dark", true, true);
            await page.evaluate((scale) => (window as any).connectionFixture.preview(scale), scale);
            const widths = await page.locator("svg path").evaluateAll((paths) => paths.map((path) => {
                const matrix = (path as SVGPathElement).getScreenCTM()!;
                const style = getComputedStyle(path);
                return Number.parseFloat(style.strokeWidth) * (style.vectorEffect === "non-scaling-stroke" ? 1 : Math.hypot(matrix.a, matrix.b));
            }));
            const beam = [0.35, 0.6, 0.9, 1.2, 1.4, 1.65, 1.9, 2.1];
            const expected = [16, 1.4, ...beam, 1.4, ...beam];
            expect(widths.length).toBe(expected.length);
            widths.forEach((width, index) => expect(width).toBeCloseTo(expected[index], 3));
            await configure(page, scale, "dark");
            await page.mouse.click(106, 100);
        }
        expect(await page.getByTestId("selected").textContent()).toBe("5");
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 30_000);
