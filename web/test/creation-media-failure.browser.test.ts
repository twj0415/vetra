import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { productCss } from "./fixtures/product-css";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
let script: string;
let css: string;

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: ["failure-harness"], target: "browser",
        define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
        plugins: [{ name: "failure-harness", setup(builder) {
            builder.onResolve({ filter: /^failure-harness$/ }, () => ({ path: "fixture", namespace: "fixture" }));
            builder.onResolve({ filter: /^@\// }, args => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
            builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ loader: "tsx", resolveDir: import.meta.dir, contents: `
                import { createRoot } from "react-dom/client";
                import { Button, ConfigProvider } from "antd";
                import { CreationMediaFailure, CreationTaskStatus } from "@/pages/create/creation-media-failure";
                import { CreationGenerationHeading } from "@/pages/create/creation-progress";
                import { generationStateView } from "@/lib/generation-state-view";
                import { CreationFailure } from "@/pages/create/creation-failure";
                import { getAntThemeConfig } from "@/lib/app-theme";
                const { dark, ratio, uncertain, text, blocked, busy, phase, kind = "image" } = window.fixture;
                const task = { id: "task_failure_123", type: "canvas_" + kind, status: "failed", stage: uncertain ? "submission_unknown" : "连接服务", errorCode: blocked ? "moderation_input" : "request_not_sent", error: "未能连接服务，本次请求尚未提交", failureDiagnostics: { source: "upstream_response", summary: "HTTP 503 at https://private.example/path?token=secret" }, attempts: 1, createdAt: "2026-11-04", updatedAt: "2026-11-04" };
                createRoot(document.getElementById("root")).render(<ConfigProvider theme={getAntThemeConfig(dark)}>
                    <div className="creation-chat">{text ? <div className="creation-chat-answer-content"><p>已完成的故事开头。</p><CreationFailure compact recordId="turn_failure_123" title="回复未完成" message="模型服务暂时不可用" error="HTTP 503 at https://private.example/path?token=secret" busy={busy} onRetry={() => { window.retries++; }} /></div> : <div className="creation-generation-results"><div className="creation-generation-gallery" data-count="4">
                        {[0, 1, 2].map(index => <div className="creation-generation-item" key={index}><div className="creation-chat-result"><div className="creation-media-grid" data-count="1"><div className="creation-chat-media" data-kind={kind} style={{ "--creation-media-ratio": ratio.replace(":", " / ") }}><div className="creation-media-frame" style={{ aspectRatio: ratio.replace(":", " / ") }} /><div className="creation-media-actions"><div className="creation-media-commands"><Button className="creation-artifact-command" type="text" shape="circle" aria-label="作品操作">⋯</Button></div></div></div></div></div></div>)}
                        <div className="creation-generation-item"><div className="creation-chat-result">{phase ? <><CreationGenerationHeading status="running" elapsed="15 秒" /><CreationTaskStatus task={task} kind={kind} ratio={ratio} compactMedia view={generationStateView(phase, { title: phase === "queued" ? "排队等待中" : phase === "saving" ? "正在保存" : "正在生成" })} /></> : <CreationMediaFailure task={task} kind={kind} ratio={ratio} uncertain={uncertain} busy={busy} onRetry={() => { window.retries++; }} onRefresh={() => { window.refreshes++; }} />}</div></div>
                    </div></div>}</div>
                </ConfigProvider>);
            ` }));
        } }],
    });
    if (!build.success) throw Error(build.logs.join("\n"));
    script = await build.outputs.find(file => file.path.endsWith(".js"))!.text();
    css = await productCss() + await Bun.file(import.meta.dir + "/../src/pages/create/creation-chat.css").text() + (await Promise.all(build.outputs.filter(file => file.path.endsWith(".css")).map(file => file.text()))).join("\n");
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
        const dark = new URL(request.url).searchParams.get("dark") === "true";
        return new Response(`<html class="${dark ? "dark" : ""}"><head><style>${css}</style></head><body><div id="root"></div></body></html>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ executablePath, headless: true });
}, 60_000);

afterAll(async () => { await browser?.close(); server?.stop(true); });

for (const dark of [false, true]) for (const ratio of ["1:1", "3:2", "16:9", "9:16"]) test(`media failure actions stay inside the original ratio placeholder dark=${dark} ratio=${ratio}`, async () => {
    const page = await browser.newPage({ viewport: { width: 800, height: 700 }, reducedMotion: "reduce" });
    try {
        await page.goto(server.url + `?dark=${dark}`);
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await page.evaluate(fixture => { Object.assign(window, { fixture, retries: 0, refreshes: 0 }); }, { dark, ratio, uncertain: false });
        await page.addScriptTag({ content: script });
        const status = page.locator(".creation-task-status");
        await status.waitFor();
        const frame = status.locator(".creation-media-pending");
        const box = (await frame.boundingBox())!;
        const statusBox = (await status.boundingBox())!;
        expect(statusBox.y).toBeLessThanOrEqual(box.y);
        expect(Math.abs(box.x - statusBox.x)).toBeLessThan(1);
        expect(await status.locator(".creation-media-status-overlay").count()).toBe(1);
        const actionsBox = (await frame.locator(".creation-task-status-actions").boundingBox())!;
        expect(actionsBox.y).toBeGreaterThanOrEqual(box.y);
        expect(actionsBox.y + actionsBox.height).toBeLessThanOrEqual(box.y + box.height);
        expect(await frame.evaluate(element => getComputedStyle(element, "::before").animationName)).toBe("none");
        const reference = (await page.locator(".creation-media-frame").first().boundingBox())!;
        expect(Math.abs(box.width - reference.width)).toBeLessThan(1);
        expect(Math.abs(box.height - reference.height)).toBeLessThan(1);
        expect(await page.locator(".creation-media-failure").count()).toBe(0);
        expect(await page.getByRole("button", { name: "复制错误", exact: true }).count()).toBe(0);
        await status.getByRole("button", { name: "查看详情", exact: true }).click();
        const dialog = page.locator('[role="dialog"]');
        await dialog.waitFor();
        await page.waitForFunction(() => (document.querySelector('[role="dialog"]')?.getBoundingClientRect().width || 0) > 700);
        expect(await dialog.locator("dd", { hasText: "task_failure_123" }).count()).toBe(1);
        await dialog.getByRole("button", { name: "复制排查信息", exact: true }).click();
        const diagnostics = await page.evaluate(() => navigator.clipboard.readText());
        expect(diagnostics).toContain("任务 ID：task_failure_123");
        expect(diagnostics).not.toMatch(/private\.example|token=secret/);
        await dialog.getByRole("button", { name: "关闭", exact: true }).click();
        await dialog.waitFor({ state: "hidden" });
        if (ratio === "1:1") {
            mkdirSync(import.meta.dir + "/../../.local/cache/creation-failure", { recursive: true });
            await page.locator(".creation-generation-gallery").screenshot({ path: import.meta.dir + `/../../.local/cache/creation-failure/media-${dark ? "dark" : "light"}.png`, animations: "disabled" });
        }
    } finally { await page.close(); }
}, 15_000);

test("uncertain submission refreshes the original task without resubmission", async () => {
    const page = await browser.newPage({ viewport: { width: 375, height: 700 }, reducedMotion: "reduce" });
    try {
        await page.goto(server.url + "?dark=true");
        await page.evaluate(() => { Object.assign(window, { fixture: { dark: true, ratio: "1:1", uncertain: true }, retries: 0, refreshes: 0 }); });
        await page.addScriptTag({ content: script });
        const status = page.locator(".creation-task-status");
        await status.waitFor();
        expect(await status.getAttribute("data-tone")).toBe("warning");
        expect(await status.innerText()).toContain("待确认");
        expect(await status.innerText()).toMatch(/核\s*对/);
        expect(await page.getByRole("button", { name: "重新生成", exact: true }).count()).toBe(0);
        await page.getByRole("button", { name: /^核\s*对$/ }).click();
        expect(await page.evaluate(() => (window as unknown as { refreshes: number }).refreshes)).toBe(1);
        expect(await page.evaluate(() => (window as unknown as { retries: number }).retries)).toBe(0);
        await status.getByRole("button", { name: "查看详情", exact: true }).click();
        await page.locator('[role="dialog"]').waitFor();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    } finally { await page.close(); }
}, 15_000);

for (const dark of [false, true]) test(`text failure retains partial reply and exposes safe recovery dark=${dark}`, async () => {
    const page = await browser.newPage({ viewport: { width: 375, height: 700 }, reducedMotion: "reduce" });
    try {
        await page.goto(server.url + `?dark=${dark}`);
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await page.evaluate(fixture => { Object.assign(window, { fixture, retries: 0 }); }, { dark, text: true });
        await page.addScriptTag({ content: script });
        await page.getByText("已完成的故事开头。", { exact: true }).waitFor();
        const failure = page.locator(".creation-failure");
        const alert = failure.getByRole("alert");
        const actions = failure.getByRole("group", { name: "错误操作" });
        expect((await actions.boundingBox())!.y).toBeGreaterThanOrEqual((await alert.boundingBox())!.y + (await alert.boundingBox())!.height);
        expect(await failure.innerText()).not.toMatch(/HTTP|private\.example|turn_failure_123/);
        await failure.getByRole("button", { name: "重新生成", exact: true }).click();
        expect(await page.evaluate(() => (window as unknown as { retries: number }).retries)).toBe(1);
        expect(await failure.getByRole("button").count()).toBe(2);
        expect(await page.getByRole("dialog").count()).toBe(0);
        mkdirSync(import.meta.dir + "/../../.local/cache/creation-failure", { recursive: true });
        await page.locator(".creation-chat-answer-content").screenshot({ path: import.meta.dir + `/../../.local/cache/creation-failure/text-${dark ? "dark" : "light"}.png`, animations: "disabled" });
        await failure.getByRole("button", { name: "查看详情", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: /^回复未完成/ });
        await dialog.waitFor();
        await dialog.getByRole("button", { name: "复制排查信息", exact: true }).click();
        const diagnostics = await page.evaluate(() => navigator.clipboard.readText());
        expect(diagnostics).toContain("任务 ID：turn_failure_123");
        expect(diagnostics).toContain("503");
        expect(diagnostics).not.toMatch(/private\.example|token=secret/);
        const details = await dialog.innerText();
        expect(details).toContain("turn_failure_123");
        expect(details).not.toMatch(/private\.example|token=secret/);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    } finally { await page.close(); }
}, 15_000);

for (const blocked of [false, true]) test(`video recovery respects busy and blocked states blocked=${blocked}`, async () => {
    const page = await browser.newPage({ viewport: { width: 800, height: 700 }, reducedMotion: "reduce" });
    try {
        await page.goto(server.url + "?dark=true");
        await page.evaluate(fixture => { Object.assign(window, { fixture, retries: 0 }); }, { dark: true, ratio: "16:9", kind: "video", blocked, busy: !blocked });
        await page.addScriptTag({ content: script });
        await page.locator('.creation-media-state[data-kind="video"]').waitFor();
        const retry = page.getByRole("button", { name: /重新生成/ });
        if (blocked) expect(await retry.count()).toBe(0);
        else expect(await retry.isDisabled()).toBe(true);
        expect(await page.getByRole("button", { name: "查看详情", exact: true }).isEnabled()).toBe(true);
        expect(await page.evaluate(() => (window as unknown as { retries: number }).retries)).toBe(0);
    } finally { await page.close(); }
}, 15_000);

for (const kind of ["image", "video"] as const) for (const width of [375, 800]) test(`active ${kind} cards wrap and honor reduced motion width=${width}`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "no-preference" });
    try {
        for (const phase of ["queued", "generating", "saving"]) {
            await page.goto(server.url + "?dark=true");
            await page.evaluate(fixture => { Object.assign(window, { fixture }); }, { dark: true, ratio: "16:9", kind, phase });
            await page.addScriptTag({ content: script });
            const frame = page.locator(".creation-media-pending");
            await frame.waitFor();
            expect(await page.locator(".creation-task-status-media").getAttribute("aria-busy")).toBe("true");
            expect(await frame.evaluate(element => getComputedStyle(element, "::before").animationName)).toBe("creation-media-develop");
            expect(await frame.evaluate(element => getComputedStyle(element, "::after").animationName)).toBe(kind === "video" ? "creation-media-sweep" : "none");
            expect(await page.locator(".creation-status-dot").evaluate(element => getComputedStyle(element).animationName)).toBe("creation-thinking");
            expect(await frame.locator("svg").count()).toBe(0);
            const titleBox = (await page.locator(".creation-chat-thinking").boundingBox())!;
            const elapsedBox = (await page.locator(".creation-progress-heading > .creation-task-elapsed").boundingBox())!;
            expect(elapsedBox.x).toBeGreaterThan(titleBox.x + titleBox.width);
            expect(Math.abs(elapsedBox.y + elapsedBox.height / 2 - titleBox.y - titleBox.height / 2)).toBeLessThan(2);
            expect(await page.locator(".creation-generation-metadata").count()).toBe(0);
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            const boxes = await page.locator(".creation-generation-item").evaluateAll(elements => elements.map(element => { const rect = element.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width }; }));
            const gallery = page.locator(".creation-generation-gallery");
            const galleryWidth = (await gallery.boundingBox())!.width;
            const gap = await gallery.evaluate(element => parseFloat(getComputedStyle(element).columnGap));
            const perRow = Math.max(1, Math.floor((galleryWidth + gap) / (boxes[0].width + gap)));
            boxes.forEach((box, index) => {
                if (index < perRow) expect(box.y).toBe(boxes[0].y);
                else expect(box.y).toBeGreaterThan(boxes[0].y);
            });
            if (kind === "image") {
                const imageFrames = await page.locator(".creation-media-frame, .creation-media-pending").evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height));
                imageFrames.forEach(height => expect(height).toBeCloseTo(140, 0));
                expect(boxes[0].width).toBeCloseTo(140 * 16 / 9, 0);
            } else expect(boxes[0].width).toBeLessThanOrEqual(176);
        }
        await page.emulateMedia({ reducedMotion: "reduce" });
        expect(await page.locator(".creation-media-pending").evaluate(element => getComputedStyle(element, "::before").animationName)).toBe("none");
        expect(await page.locator(".creation-status-dot").evaluate(element => getComputedStyle(element).animationName)).toBe("none");
        mkdirSync(import.meta.dir + "/../../.local/cache/creation-failure", { recursive: true });
        await page.locator(".creation-generation-gallery").screenshot({ path: import.meta.dir + `/../../.local/cache/creation-failure/${kind}-active-${width}.png`, animations: "disabled" });
    } finally { await page.close(); }
}, 15_000);
