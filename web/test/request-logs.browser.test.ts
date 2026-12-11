import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { productCss } from "./fixtures/product-css";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
const screenshotDir = import.meta.dir + "/../../.local/cache/request-logs";
// 日志页搜索框用 CollectionSearch，没有单独的 label 时可访问名称就是占位文字。
const searchBox = { name: "搜索编号、模型、接口或错误" };

// 日志页筛选是 antd Select：点开后只点可见的选项行，rc-select 另有一份零尺寸的无障碍列表。
async function chooseOption(page: Page, label: string, text: string) {
    await page.getByRole("combobox", { name: label, exact: true }).click();
    const popup = page.locator(".ant-select-dropdown:visible");
    await popup.locator(".ant-select-item-option", { hasText: new RegExp(`^${text}$`) }).click();
    await popup.waitFor({ state: "hidden" });
}
const fixtures = new Map<string, { items: Record<string, unknown>[]; deletes: string[][]; fail: boolean }>();

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/request-logs-harness.tsx"], target: "browser",
        define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
        plugins: [{ name: "request-logs-fixture", setup(builder) {
            builder.onResolve({ filter: /^@\// }, args => args.path === "@/services/api/request" ? { path: args.path, namespace: "http-stub" } : { path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) });
            builder.onLoad({ filter: /.*/, namespace: "http-stub" }, () => ({ loader: "ts", contents: `
                async function request(method, path, body, config) {
                    const url = new URL('/api' + path, location.origin);
                    for (const [key, value] of Object.entries(config?.params || {})) if (value !== undefined) url.searchParams.set(key, String(value));
                    const response = await fetch(url, { method, signal: config?.signal, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
                    const payload = await response.json();
                    if (!response.ok) throw new Error(payload.msg);
                    return payload.data;
                }
                export const http = { get: (path, config) => request('GET', path, undefined, config), delete: path => request('DELETE', path), post: (path, body) => request('POST', path, body) };
            ` }));
        } }],
    });
    if (!build.success) throw Error(build.logs.join("\n"));
    const script = await build.outputs.find(file => file.path.endsWith(".js"))!.text();
    const css = await productCss();
    server = Bun.serve({ port: 0, async fetch(request) {
        const url = new URL(request.url);
        const ok = (data: unknown) => Response.json({ data });
        if (url.pathname === "/app.js") return new Response(script, { headers: { "Content-Type": "text/javascript" } });
        if (url.pathname === "/style.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
        const key = request.headers.get("x-test-id") || "default";
        const state = fixtures.get(key)!;
        if (url.pathname === "/api/request-logs") {
            const page = Number(url.searchParams.get("page") || 1), pageSize = Number(url.searchParams.get("pageSize") || 20);
            const query = url.searchParams.get("q") || "";
            const items = state.items.filter(item => [item.model, item.id, item.taskId, item.turnId, item.requestId].some(value => String(value || "").includes(query)) && (!url.searchParams.get("capability") || item.capability === url.searchParams.get("capability")) && (!url.searchParams.get("origin") || item.origin === url.searchParams.get("origin")));
            return ok({ items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize });
        }
        if (url.pathname.startsWith("/api/request-logs/")) {
            if (request.method === "DELETE" || request.method === "POST") {
                const ids = request.method === "POST" ? (await request.json()).ids as string[] : [url.pathname.split("/").pop()!];
                state.deletes.push(ids);
                if (state.fail) return Response.json({ msg: "所选日志仍用于恢复，整批未删除" }, { status: 409 });
                state.items = state.items.filter(item => !ids.includes(String(item.id)));
                return ok({ deleted: request.method === "POST" ? ids.length : true });
            }
            return ok(state.items.find(item => item.id === url.pathname.split("/").pop()));
        }
        return new Response('<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "Content-Type": "text/html" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ executablePath, headless: true });
    mkdirSync(screenshotDir, { recursive: true });
}, 60000);

afterAll(async () => { await browser?.close(); server?.stop(true); });

test("record link prefilters request logs by task or turn identity", async () => {
    const key = "record-lookup";
    fixtures.set(key, { items: [
        { id: "log-A", taskId: "task-A", model: "image", capability: "image", status: "failed", createdAt: "2026-10-21T01:00:00Z", durationMs: 100 },
        { id: "log-B", turnId: "turn-B", model: "chat", capability: "text", status: "failed", createdAt: "2026-10-21T01:00:00Z", durationMs: 100 },
    ], deletes: [], fail: false });
    const page = await browser.newPage({ extraHTTPHeaders: { "x-test-id": key } });
    try {
        for (const [identity, log] of [["task-A", "log-A"], ["turn-B", "log-B"]]) {
            await page.goto(server.url + "?q=" + identity);
            await page.getByRole("checkbox", { name: `选择请求 ${log}`, exact: true }).waitFor();
            expect(await page.getByRole("textbox", searchBox).inputValue()).toBe(identity);
            expect(await page.getByRole("button", { name: "查看详情", exact: true }).count()).toBe(1);
        }
    } finally { await page.close(); }
});

for (const dark of [false, true]) test(`request log failure reason and upstream details dark=${dark}`, async () => {
    const key = `failure-details-${dark}`;
    fixtures.set(key, {items: [
        {id: 'gateway', model: 'image', capability: 'image', status: 'failed', statusCode: 502, errorCode: 'provider_unavailable', errorReason: '模型服务暂时不可用', providerErrorCode: 'gateway_error', providerErrorMessage: 'Upstream request failed', errorAction: '请稍后重试'},
        {id: 'rejected', model: 'image', capability: 'image', status: 'failed', statusCode: 400, errorCode: 'invalid_params', errorReason: '模型拒绝了本次请求', providerErrorMessage: '您的请求无法用于生成图像。该请求可能因安全政策被拦截，或不适合进行图像生成。', errorAction: '请查看上游说明，确认原因后再重试'},
        {id: 'network', model: 'image', capability: 'image', status: 'failed', errorReason: '网络连接失败', errorAction: '请检查网络并核对原任务状态后，再决定是否重新生成'},
        {id: 'legacy', model: 'image', capability: 'image', status: 'failed', statusCode: 502, error: '历史错误'},
    ].map(item => ({durationMs: 1250, createdAt: '2026-10-21T01:00:00Z', method: 'POST', path: '/v1/images/generations', apiFormat: 'openai', ...item})), deletes: [], fail: false});
    const page = await browser.newPage({viewport: {width: 1440, height: 900}, reducedMotion: 'reduce', extraHTTPHeaders: {'x-test-id': key}});
    page.setDefaultTimeout(5000);
    try {
        await page.goto(server.url + (dark ? '?dark' : ''));
        for (const [id, title, upstream] of [
            ['gateway', '模型服务暂时不可用（HTTP 502）', '上游：Upstream request failed'],
            ['rejected', '模型拒绝了本次请求（HTTP 400）', '上游：您的请求无法用于生成图像。该请求可能因安全政策被拦截，或不适合进行图像生成。'],
            ['network', '网络连接失败', '上游：未收到上游错误响应'],
            ['legacy', '历史错误（HTTP 502）', '上游：未记录可展示的上游错误详情'],
        ]) {
            await page.getByRole('row').filter({has: page.getByRole('checkbox', {name: `选择请求 ${id}`, exact: true})}).getByRole('button', {name: '查看详情', exact: true}).click();
            const dialog = page.getByRole('dialog');
            await dialog.getByText(title, {exact: true}).waitFor();
            await dialog.getByText(upstream, {exact: true}).waitFor();
            if (id === 'gateway') {
                await dialog.getByText('建议：请稍后重试', {exact: true}).waitFor();
                await dialog.getByText('gateway_error', {exact: true}).waitFor();
                await page.screenshot({path: `${screenshotDir}/failure-${dark ? 'dark' : 'light'}.png`, fullPage: true});
            }
            await page.setViewportSize({width: 390, height: 844});
            expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
            await dialog.getByRole('button', {name: /close|关闭/i}).click();
            await dialog.waitFor({state: 'hidden'});
            await page.setViewportSize({width: 1440, height: 900});
        }
    } finally {await page.close();}
}, 30000);

for (const dark of [false, true]) test(`request log type and origin filters dark=${dark}`, async () => {
    const key = `filters-${dark}`;
    fixtures.set(key, { items: [
        {id: "text-creation", model: "text-model", capability: "text", origin: "creation", source: "assistant-runtime", status: "succeeded", statusCode: 200, durationMs: 1500, createdAt: "2026-10-21T01:00:00Z"},
        {id: "image-canvas", model: "image-model", capability: "image", origin: "canvas", source: "backend-task", status: "failed", statusCode: 502, durationMs: 100, createdAt: "2026-10-21T01:00:00Z"},
        {id: "text-canvas", model: "text-model", capability: "text", origin: "canvas", source: "assistant-runtime", status: "cancelled", statusCode: 200, durationMs: 500, createdAt: "2026-10-21T01:00:00Z"},
    ], deletes: [], fail: false });
    const page = await browser.newPage({viewport: {width: 1280, height: 800}, reducedMotion: "reduce", extraHTTPHeaders: {"x-test-id": key}});
    page.setDefaultTimeout(5000);
    try {
        await page.goto(server.url + (dark ? "?dark" : ""));
        await page.getByRole("checkbox", {name: "选择请求 image-canvas", exact: true}).waitFor();
        await page.getByRole("checkbox", {name: "选择请求 text-creation", exact: true}).check();
        await chooseOption(page, "请求类型", "文本");
        await page.getByText("1-2 / 共 2 条", {exact: true}).waitFor();
        expect(await page.getByRole("checkbox", {name: "选择请求 text-creation", exact: true}).isChecked()).toBe(false);
        await chooseOption(page, "请求来源", "创作");
        await page.getByText("1-1 / 共 1 条", {exact: true}).waitFor();
        expect(await page.getByRole("row").count()).toBe(2);
        await page.screenshot({path: `${screenshotDir}/filters-${dark ? "dark" : "light"}.png`, fullPage: true});
        await page.getByRole("button", {name: "查看详情", exact: true}).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByText("请求概览", {exact: true}).waitFor();
        await dialog.getByText("结束时间", {exact: true}).waitFor();
        expect(await dialog.getByText("助手对话", {exact: true}).count()).toBe(1);
        await dialog.getByRole("button", {name: /close|关闭/i}).click();
        await dialog.waitFor({state: "hidden"});
        await page.setViewportSize({width: 390, height: 844});
        await page.screenshot({path: `${screenshotDir}/mobile-${dark ? "dark" : "light"}.png`, fullPage: true});
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    } finally {await page.close();}
}, 30000);

for (const dark of [false, true]) test(`request log selection, delete rollback and pagination dark=${dark}`, async () => {
    const key = String(dark);
    const state = { items: Array.from({ length: 21 }, (_, index) => ({ id: `log-${index + 1}`, capability: "image", model: `model-${index + 1}`, status: "failed", statusCode: 502, durationMs: 1200, createdAt: "2026-10-21T01:00:00Z" })) as Record<string, unknown>[], deletes: [] as string[][], fail: false };
    fixtures.set(key, state);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", extraHTTPHeaders: { "x-test-id": key } });
    page.setDefaultTimeout(5000);
    try {
        await page.goto(server.url + (dark ? "?dark" : ""));
        await page.getByRole("checkbox", { name: "全选本页", exact: true }).waitFor();
        await page.getByRole("combobox", { name: "每页条数", exact: true }).click();
        await page.locator(".ant-select-dropdown").getByText("50 条/页", { exact: true }).click();
        await page.getByRole("checkbox", { name: "选择请求 log-21", exact: true }).waitFor();
        expect(await page.getByRole("row").count()).toBe(22);
        await page.getByRole("combobox", { name: "每页条数", exact: true }).click();
        await page.locator(".ant-select-dropdown").getByText("100 条/页", { exact: true }).click();
        await page.getByText("100 条/页", { exact: true }).first().waitFor();
        await page.getByRole("combobox", { name: "每页条数", exact: true }).click();
        await page.locator(".ant-select-dropdown").getByText("20 条/页", { exact: true }).click();
        await page.getByText("1-20 / 共 21 条", { exact: true }).waitFor();
        await page.getByRole("checkbox", { name: "全选本页", exact: true }).check();
        await page.getByText("已选 20 条（本页）", { exact: true }).waitFor();
        expect(await page.getByRole("dialog").count()).toBe(0);
        await page.getByRole("textbox", searchBox).fill("model-21");
        await page.getByText("1-1 / 共 1 条", { exact: true }).waitFor();
        expect(await page.getByRole("checkbox", { name: "选择请求 log-21", exact: true }).isChecked()).toBe(false);
        await page.getByRole("button", { name: "查看详情", exact: true }).click();
        await page.getByRole("dialog").getByText("请求概览", { exact: true }).waitFor();
        await page.getByRole("dialog").getByRole("button", { name: /close|关闭/i }).click();
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        await page.getByRole("textbox", searchBox).fill("");
        await page.getByText("1-20 / 共 21 条", { exact: true }).waitFor();
        await page.getByRole("button", { name: "下一页", exact: true }).click();
        await page.getByRole("checkbox", { name: "选择请求 log-21", exact: true }).waitFor();
        // 翻页会清空选择；没有选中项时不出现批量操作条，也就没有批量删除入口。
        expect(await page.getByRole("group", { name: "批量操作", exact: true }).count()).toBe(0);
        const row = page.getByRole("row").filter({ has: page.getByRole("checkbox", { name: "选择请求 log-21", exact: true }) });
        await row.getByRole("button", { name: "删除", exact: true }).click();
        await page.getByRole("dialog").getByRole("button", { name: /取\s*消/ }).click();
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        expect(state.deletes).toEqual([]);
        await row.getByRole("button", { name: "删除", exact: true }).click();
        await page.getByRole("dialog").getByRole("button", { name: /删\s*除/ }).click();
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        await page.getByRole("checkbox", { name: "选择请求 log-1", exact: true }).waitFor();
        await page.locator(".ant-message").getByText("已删除 1 条请求日志", { exact: true }).waitFor();
        expect(state.deletes).toEqual([["log-21"]]);
        expect(await page.getByRole("button", { name: "下一页", exact: true }).isDisabled()).toBe(true);
        await page.getByRole("checkbox", { name: "选择请求 log-1", exact: true }).check();
        await page.getByRole("checkbox", { name: "选择请求 log-2", exact: true }).check();
        state.fail = true;
        await page.getByRole("button", { name: /批量删除/ }).click();
        await page.getByRole("dialog").getByRole("button", { name: /删\s*除/ }).click();
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        await page.locator(".ant-message").getByText("所选日志仍用于恢复，整批未删除").waitFor();
        expect(await page.locator("section[aria-label='模型请求记录'] > .ant-alert").count()).toBe(0);
        expect(state.items.length).toBe(20);
        expect(await page.getByRole("checkbox", { name: "选择请求 log-1", exact: true }).isChecked()).toBe(true);
        state.fail = false;
        await page.getByRole("checkbox", { name: "全选本页", exact: true }).check();
        await page.screenshot({ path: `${screenshotDir}/${dark ? "dark" : "light"}.png`, fullPage: true });
        await page.getByRole("button", { name: /批量删除/ }).click();
        await page.getByRole("dialog").getByRole("button", { name: /删\s*除/ }).click();
        await page.getByText("暂无模型请求记录", { exact: true }).waitFor();
        expect(state.items.length).toBe(0);
        expect(await page.getByRole("navigation", { name: "分页" }).count()).toBe(1);
    } finally { await page.close(); }
}, 30000);
