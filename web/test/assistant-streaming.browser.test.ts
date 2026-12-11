import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { productCss } from "./fixtures/product-css";

setDefaultTimeout(30000);

let browser: Browser, server: ReturnType<typeof Bun.serve>, script: string;

beforeAll(async () => {
    const build = await Bun.build({ entrypoints: ["streaming-harness"], target: "browser", format: "iife", define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"', __VETRA_HEAVY_MEDIA_ENABLED__: "false" }, plugins: [{ name: "streaming-fixture", setup(builder) {
        builder.onResolve({ filter: /^streaming-harness$/ }, () => ({ path: "fixture", namespace: "fixture" }));
        builder.onResolve({ filter: /^@\// }, args => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
        builder.onResolve({ filter: /^shiki$/ }, () => ({ path: "shiki", namespace: "fixture" }));
        builder.onLoad({ filter: /^shiki$/, namespace: "fixture" }, () => ({ loader: "js", contents: `
            export async function createHighlighter() { return { codeToHtml(text) {
                window.highlightCalls = (window.highlightCalls || 0) + 1;
                return '<pre><code>' + text.replaceAll('&', '&amp;').replaceAll('<', '&lt;') + '</code></pre>';
            } }; }
        ` }));
        builder.onLoad({ filter: /^fixture$/, namespace: "fixture" }, () => ({ loader: "tsx", resolveDir: import.meta.dir, contents: `
            import { createRoot } from 'react-dom/client';
            import { useState } from 'react';
            import { AIMessageMarkdown } from '@/components/ai/ai-message-markdown';
            import { AssistantMessageContent } from '@/components/assistant/assistant-message-content';
            import { AssistantProcess } from '@/components/assistant/assistant-process';
            import '@/pages/create/creation-chat.css';
            const initial = window.fixture;
            function Harness() {
                const [running, setRunning] = useState(initial.running !== false);
                const [text, setText] = useState(initial.text || '这是一段中文回复。');
                const [committed, setCommitted] = useState(false);
                const [fallback, setFallback] = useState(Boolean(initial.fallback));
                const [second, setSecond] = useState(false);
                const [stopped, setStopped] = useState(false);
                const tool = { type: 'tool', id: 'read', toolCallId: 'read', toolName: 'document_read', state: 'completed' };
                const parts = fallback ? undefined : [
                    ...(initial.tools ? [tool] : []),
                    { type: 'text', id: committed ? 'entry:5:0:0' : 'pending:1:0', text },
                    ...(second ? [tool, { type: 'text', id: 'pending:2:0', text: '这是工具之后的第二段正文。' }] : []),
                ];
                return <main className={'creation-chat' + (initial.noMotion ? ' no-motion' : '')} style={{ display: 'block', maxWidth: 680, margin: '40px auto', padding: 16 }}>
                    <div className="creation-chat-answer"><div className="creation-chat-answer-content">
                        <AssistantProcess parts={parts} running={running} animateExit={initial.animateExit !== false} outcome={stopped ? 'stopped' : undefined} />
                        <AssistantMessageContent preserveTextIdentity={initial.preserveTextIdentity !== false} parts={parts} reply={text} renderText={(value, id) => initial.preserveTextIdentity === false
                            ? <AIMessageMarkdown key={id} isStreaming={running}>{value}</AIMessageMarkdown>
                            : <AIMessageMarkdown isStreaming={running}>{value}</AIMessageMarkdown>} />
                    </div></div>
                    <button onClick={() => setText(value => value + '新增文字连续显示。')}>追加文字</button>
                    <button onClick={() => setCommitted(true)}>提交消息</button>
                    <button onClick={() => setFallback(value => !value)}>切换正文来源</button>
                    <button onClick={() => setSecond(true)}>追加第二段</button>
                    <button onClick={() => setRunning(false)}>完成回复</button>
                    <button onClick={() => { setStopped(true); setRunning(false); }}>停止回复</button>
                </main>;
            }
            createRoot(document.getElementById('root')).render(<Harness />);
        ` }));
    } }] });
    if (!build.success) throw new Error(build.logs.join("\n"));
    script = await build.outputs.find(file => file.path.endsWith(".js"))!.text();
    const css = await productCss() + (await Promise.all(build.outputs.filter(file => file.path.endsWith(".css")).map(file => file.text()))).join("\n");
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch() {
        return new Response(`<html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><body class="app-user-workspace" style="background:var(--user-page-bg);color:var(--user-ink)"><div id="root"></div></body></html>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ executablePath, headless: true });
}, 60000);
afterAll(async () => { await browser?.close(); server?.stop(true); });

async function open(fixture: Record<string, unknown> = {}, reducedMotion: "reduce" | "no-preference" = "reduce", width = 960, dark = false) {
    const page = await browser.newPage({ viewport: { width, height: 760 }, reducedMotion });
    page.setDefaultTimeout(7000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(String(server.url));
    await page.evaluate(({ fixture, dark }) => { Object.assign(window, { fixture }); document.documentElement.classList.toggle("dark", dark); }, { fixture, dark });
    await page.addScriptTag({ content: script });
    try {
        await page.locator(".ai-message-markdown").first().waitFor();
        expect(errors).toEqual([]);
        return page;
    } catch (error) {
        await page.close();
        throw new Error(`Streaming fixture did not render: ${errors.join("; ")}`, { cause: error });
    }
}

async function saveNodes(page: Page) {
    await page.evaluate(() => Object.assign(window, {
        savedMarkdown: document.querySelector(".ai-message-markdown"),
        savedParagraph: document.querySelector(".ai-message-markdown-paragraph"),
        savedCharacter: document.querySelector("[data-sd-animate]"),
    }));
}

async function expectSameNodes(page: Page) {
    expect(await page.evaluate(() => {
        const saved = window as typeof window & { savedMarkdown: Element; savedParagraph: Element };
        return saved.savedMarkdown === document.querySelector(".ai-message-markdown")
            && saved.savedParagraph === document.querySelector(".ai-message-markdown-paragraph");
    })).toBe(true);
}

test("Chinese text keeps its nodes through append, commit, completion and stop", async () => {
    for (const dark of [false, true]) for (const end of ["完成回复", "停止回复"]) {
        const page = await open({}, "no-preference", 960, dark);
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        try {
            await saveNodes(page);
            const animation = await page.locator("[data-sd-animate]").evaluateAll(elements => elements.map(element => ({
                text: element.textContent || "",
                delay: parseFloat((element as HTMLElement).style.getPropertyValue("--sd-delay")) || 0,
            })));
            expect(animation.map(character => character.text).join("")).toBe("这是一段中文回复。");
            expect(animation.every(character => Array.from(character.text).length === 1)).toBe(true);
            expect(animation.at(-1)!.delay).toBeGreaterThan(animation[0].delay);
            await page.getByRole("button", { name: "追加文字", exact: true }).click();
            await page.getByText("这是一段中文回复。新增文字连续显示。", { exact: true }).waitFor();
            await expectSameNodes(page);
            expect(await page.locator("[data-sd-animate]").first().evaluate(element => (element as HTMLElement).style.getPropertyValue("--sd-duration"))).toBe("0ms");
            expect(await page.evaluate(() => (window as typeof window & { savedCharacter: Element }).savedCharacter === document.querySelector("[data-sd-animate]"))).toBe(true);
            await page.getByRole("button", { name: "提交消息", exact: true }).click();
            await expectSameNodes(page);
            expect(await page.evaluate(() => (window as typeof window & { savedCharacter: Element }).savedCharacter === document.querySelector("[data-sd-animate]"))).toBe(true);
            const height = await page.locator(".ai-message-markdown").evaluate(element => element.getBoundingClientRect().height);
            await page.getByRole("button", { name: end, exact: true }).click();
            await page.locator(".ai-message-markdown-streaming").waitFor({ state: "detached" });
            await expectSameNodes(page);
            expect(await page.locator(".ai-message-markdown").evaluate(element => element.getBoundingClientRect().height)).toBe(height);
            expect(await page.locator("[data-sd-animate]").count()).toBe(0);
            expect(errors).toEqual([]);
        } finally { await page.close(); }
    }
});

test("historical messages and default shared components keep their original static behavior", async () => {
    const page = await open({ running: false, tools: true, animateExit: false, preserveTextIdentity: false });
    try {
        expect(await page.locator("[data-sd-animate]").count()).toBe(0);
        expect(await page.locator(".assistant-process-presence").count()).toBe(0);
        expect(await page.locator(".assistant-process-head-icon").count()).toBe(0);
        expect(await page.locator(".assistant-process").evaluate(element => getComputedStyle(element).marginBottom)).toBe("0px");
        expect(await page.locator(".ai-message-markdown").innerText()).toBe("这是一段中文回复。");
    } finally { await page.close(); }
});

test("reply fallback and ordered parts share a stable root without merging text across tools", async () => {
    const page = await open({ fallback: true });
    try {
        await saveNodes(page);
        await page.getByRole("button", { name: "切换正文来源", exact: true }).click();
        await expectSameNodes(page);
        await page.getByRole("button", { name: "追加第二段", exact: true }).click();
        await page.locator(".ai-message-markdown").nth(1).waitFor();
        expect(await page.locator(".ai-message-markdown").allTextContents()).toEqual(["这是一段中文回复。", "这是工具之后的第二段正文。"]);
        await expectSameNodes(page);
        await page.getByRole("button", { name: "提交消息", exact: true }).click();
        await expectSameNodes(page);
    } finally { await page.close(); }
});

test("code blocks retain their shell and defer highlighting until streaming ends", async () => {
    const page = await open({ text: "前言。\n\n```js\nconst n = 1;\n```" });
    try {
        await page.locator(".ai-message-codeblock").waitFor();
        await page.evaluate(() => Object.assign(window, { savedCode: document.querySelector(".ai-message-codeblock") }));
        expect(await page.evaluate(() => (window as any).highlightCalls || 0)).toBe(0);
        await page.getByRole("button", { name: "提交消息", exact: true }).click();
        await page.getByRole("button", { name: "完成回复", exact: true }).click();
        await page.waitForFunction(() => (window as any).highlightCalls === 1);
        expect(await page.evaluate(() => (window as any).savedCode === document.querySelector(".ai-message-codeblock"))).toBe(true);
        expect(await page.locator(".ai-message-codeblock").innerText()).toContain("const n = 1;");
        expect(await page.getByRole("button", { name: "复制代码", exact: true }).count()).toBe(1);
    } finally { await page.close(); }
});

test("plain status exits by shrinking, while reduced motion and no-motion skip animation", async () => {
    for (const mode of ["normal", "reduced", "disabled"]) {
        const page = await open({ noMotion: mode === "disabled" }, mode === "reduced" ? "reduce" : "no-preference");
        try {
            await page.evaluate(() => {
                const samples: number[] = [];
                let active = true;
                Object.assign(window, { processHeights: samples, stopSampling: () => { active = false; } });
                const sample = () => {
                    const height = document.querySelector(".assistant-process-presence")?.getBoundingClientRect().height || 0;
                    samples.push(height);
                    if (active) requestAnimationFrame(sample);
                };
                requestAnimationFrame(sample);
            });
            const initial = await page.locator(".assistant-process-presence").evaluate(element => element.getBoundingClientRect().height);
            await page.getByRole("button", { name: "完成回复", exact: true }).click();
            await page.locator(".assistant-process").waitFor({ state: "detached" });
            const heights = await page.evaluate(() => { (window as any).stopSampling(); return (window as any).processHeights as number[]; });
            if (mode === "normal") expect(heights.some(height => height > 1 && height < initial - 1)).toBe(true);
            else expect(heights.some(height => height > 1 && height < initial - 1)).toBe(false);
            expect(await page.locator(".ai-message-markdown").innerText()).toBe("这是一段中文回复。");
        } finally { await page.close(); }
    }
});

test("completed tool summaries keep spacing and title alignment on narrow and wide screens", async () => {
    for (const width of [375, 960]) {
        const page = await open({ tools: true }, "reduce", width);
        try {
            const label = page.locator(".assistant-process-label");
            const before = await label.evaluate(element => element.getBoundingClientRect().left);
            const gap = await page.locator(".assistant-process").evaluate(element => getComputedStyle(element).marginBottom);
            await page.getByRole("button", { name: "完成回复", exact: true }).click();
            await page.locator('.assistant-process[data-state="completed"]').waitFor();
            expect(await label.evaluate(element => element.getBoundingClientRect().left)).toBe(before);
            expect(await page.locator(".assistant-process").evaluate(element => getComputedStyle(element).marginBottom)).toBe(gap);
            expect(await page.locator(".assistant-process-head").getAttribute("aria-expanded")).toBe("false");
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        } finally { await page.close(); }
    }
});
