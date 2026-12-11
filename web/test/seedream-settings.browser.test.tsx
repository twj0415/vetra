import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { productCss } from "./fixtures/product-css";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
    const bundle = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/seedream-settings-harness.tsx"], target: "browser",
        define: { "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "import.meta.env.MODE": '"production"', "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"', "import.meta.env.VITE_CANVAS_BACKEND_URL": '"/api"', "process.env.NODE_ENV": '"production"' },
        plugins: [{ name: "source", setup(builder) { builder.onResolve({ filter: /^@\// }, args => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) })); } }],
    });
    if (!bundle.success) throw new Error(bundle.logs.join("\n"));
    const js = await bundle.outputs.find(output => output.path.endsWith(".js"))!.text();
    const css = await productCss();
    server = Bun.serve({ port: 0, fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/harness.js") return new Response(js, { headers: { "Content-Type": "application/javascript" } });
        if (path === "/harness.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
        if (path.startsWith("/api/")) return Response.json({ code: 0, data: { items: [], providers: [], total: 0 } });
        return new Response('<!doctype html><html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/harness.css"><body class="app-product-overlays"><div id="root"></div><script type="module" src="/harness.js"></script></body></html>', { headers: { "Content-Type": "text/html" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ executablePath, headless: true });
}, 60000);

afterAll(async () => { await browser?.close(); server?.stop(true); });

for (const theme of ["light", "dark"]) {
    test(`Seedream layers persist from the canvas settings to the task config (${theme})`, async () => {
        const page = await browser.newPage({ viewport: { width: 1000, height: 850 } });
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.route("**/*", route => new URL(route.request().url()).origin === server.url.origin ? route.continue() : route.abort());
        try {
            await page.goto(`${server.url}?theme=${theme}`);
            await page.getByRole("button", { name: /^高级设置/ }).click();
            await page.getByRole("switch", { name: "图层拆分", exact: true }).click();
            await page.getByLabel("Seedream 分辨率").selectOption("auto");
            await page.getByLabel("Seedream 提示词优化").selectOption("fast");
            await page.getByRole("switch", { name: "AI 水印", exact: true }).click();
            const wire = JSON.parse((await page.getByTestId("wire").textContent())!);
            expect(wire.seedreamMode).toBe("layers");
            expect(wire.size).toBe("auto");
            expect(wire.seedreamOptimize).toBe("fast");
            expect(wire.seedreamWatermark).toBe("true");
            expect(wire.transparentBackground).toBe("false");
            await page.getByRole("button", { name: "重新读取节点" }).click();
            await page.getByRole("button", { name: /^高级设置/ }).click();
            await expect(page.getByRole("switch", { name: "图层拆分", exact: true }).getAttribute("aria-checked")).resolves.toBe("true");
            expect(errors).toEqual([]);
        } finally { await page.close(); }
    }, 30000);
}

test("Seedream 4.5 exposes group controls and omits unsupported layer controls", async () => {
    const page = await browser.newPage();
    try {
        await page.goto(`${server.url}?family=4.5`);
        await page.getByRole("button", { name: /^高级设置/ }).click();
        expect(await page.getByRole("switch", { name: "图层拆分", exact: true }).count()).toBe(0);
        await page.getByLabel("关联组图上限").fill("3");
        const wire = JSON.parse((await page.getByTestId("wire").textContent())!);
        expect(wire.seedreamMaxImages).toBe("3");
    } finally { await page.close(); }
}, 30000);
