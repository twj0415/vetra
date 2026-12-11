import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";

let browser: Browser, server: ReturnType<typeof Bun.serve>;
let mode: "healthy" | "interrupted" = "interrupted";
let chatRequests = 0, historyFailures = 0, settled = false, cancelled = false;
let active = false, historyReads = 0;
let stream: ReadableStreamDefaultController<Uint8Array> | null = null;
let holdHistory = false, releaseHistory: (() => void) | null = null;
let omitSession = false, omitAdmission = false, olderTurns: Array<typeof turn> = [];
let submittedRequestId = "", historyRequestId: string | undefined, activeTurnId = "t1";
let chatHold: Promise<void> | undefined, rejectChat = false, statusUnavailable = false;
beforeEach(() => { chatHold = undefined; rejectChat = false; statusUnavailable = false; });
const turn = { turnId: "t1", userText: "hello", selectedNodeIds: [], reply: "完整回复", toolCalls: [], proposals: [], change: null, error: null, cancelled: false, createdAt: "2026-10-20" };
const ok = (data: unknown) => Response.json({ code: 0, data });
const line = (payload: unknown) => new TextEncoder().encode(JSON.stringify(payload) + "\n");

beforeEach(() => { mode = "interrupted"; chatRequests = 0; historyFailures = 0; settled = false; cancelled = false; active = false; historyReads = 0; stream = null; holdHistory = false; releaseHistory = null; omitSession = false; omitAdmission = false; olderTurns = []; });
beforeEach(() => { submittedRequestId = ""; historyRequestId = undefined; activeTurnId = "t1"; });
beforeAll(async () => {
    const build = await Bun.build({ entrypoints: [import.meta.dir + "/fixtures/creation-session-harness.tsx"], target: "browser", define: {
        "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "import.meta.env.MODE": '"production"',
        "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"', "import.meta.env.VITE_CANVAS_BACKEND_URL": '"/api"', "process.env.NODE_ENV": '"production"',
    }, plugins: [{ name: "source", setup(builder) {
        builder.onResolve({ filter: /^@\// }, args => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
    } }] });
    if (!build.success) throw new Error(build.logs.join("\n"));
    const js = await build.outputs.find(output => output.path.endsWith(".js"))!.text();
    server = Bun.serve({ port: 0, async fetch(req) {
        const url = new URL(req.url), pathname = url.pathname;
        if (pathname === "/harness.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
        if (pathname.endsWith("/assistant/ui-session")) return ok({ token: "fixture", expiresAt: "2099-01-01T00:00:00Z" });
        if (pathname.endsWith("/assistant/status")) return ok(statusUnavailable ? { available: false, reason: "model_not_configured" } : { available: true });
        if (pathname.endsWith("/assistant/sessions")) return ok({ sessionId: "s1" });
        if (pathname.endsWith("/assistant/history")) {
            historyReads++;
            if (url.searchParams.get("scopeId") === "creation-B") return ok({ sessionId: "s2", turns: [{ ...turn, turnId: "t2", reply: "新会话" }] });
            if (holdHistory) await new Promise<void>(resolve => { releaseHistory = resolve; });
            if (historyFailures > 0) { historyFailures--; return Response.json({ code: 503, reason: "host_unreachable" }, { status: 503 }); }
            return ok({ sessionId: "s1", turns: [...olderTurns, ...settled ? [{ ...turn, cancelled, clientRequestId: historyRequestId ?? submittedRequestId, ...(historyRequestId === "context:generation" || submittedRequestId === "context:generation" ? { generationPreparation: "image", generationContext: { status: "ready", operation: "image", prompt: "生成一张图", references: [] } } : {}) }] : []], active: active && !settled ? { ...turn, turnId: activeTurnId, clientRequestId: historyRequestId ?? submittedRequestId, reply: "", status: "running" } : null });
        }
        if (pathname.endsWith("/assistant/cancel")) { cancelled = true; settled = true; return ok({ accepted: true }); }
        if (pathname.endsWith("/assistant/chat")) {
            submittedRequestId = (await req.json()).clientRequestId;
            chatRequests++;
            await chatHold;
            if (rejectChat) return Response.json({ code: 400, reason: "media_not_referenced" }, { status: 400, headers: { "X-vetra-Turn-Admission": "rejected" } });
            active = true;
            return new Response(new ReadableStream<Uint8Array>({ start(controller) {
                if (!omitSession) controller.enqueue(line({ type: "session", sessionId: "s1", turnId: "t1" }));
                else controller.enqueue(new TextEncoder().encode("\n"));
                if (mode === "healthy") { stream = controller; return; }
                controller.enqueue(line({ type: "text_delta", delta: "部分回复" }));
                controller.enqueue(line({ type: "observer_error", reason: "interrupted" }));
                controller.close();
            } }), { headers: { "content-type": "application/x-ndjson", ...omitAdmission ? {} : { "X-vetra-Turn-Admission": "admitted", "X-vetra-Turn-Id": "t1" } } });
        }
        if (pathname.startsWith("/api/")) return ok({});
        return new Response('<html><div id="root"></div><script type="module" src="/harness.js"></script></html>', { headers: { "content-type": "text/html" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ executablePath, headless: true });
}, 60000);
afterAll(async () => { releaseHistory?.(); await browser?.close(); server?.stop(true); });

async function open() {
    const page = await browser.newPage();
    await page.goto(server.url.toString());
    await page.waitForFunction(() => document.querySelector('[data-testid="loading"]')?.textContent === "false");
    return page;
}
async function expectOutput(page: Page, name: string, value: string) {
    await page.waitForFunction(({ name, value }) => document.querySelector(`[data-testid="${name}"]`)?.textContent === value, { name, value });
}

test("preflight failure never inserts a message into history", async () => {
    olderTurns = [{ ...turn, turnId: "old", reply: "旧回复" }];
    const page = await open();
    try {
        statusUnavailable = true;
        await page.evaluate(() => {
            (window as any).turnChanges = [];
            new MutationObserver(() => (window as any).turnChanges.push(document.querySelector('[data-testid=ids]')?.textContent)).observe(document.querySelector('[data-testid=ids]')!, { childList: true, subtree: true, characterData: true });
        });
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await expectOutput(page, "busy", "false");
        expect(await page.getByTestId("ids").textContent()).toBe("old");
        expect(await page.evaluate(() => (window as any).turnChanges)).toEqual([]);
        expect(await page.getByTestId("admissions").textContent()).toBe("0");
        expect(chatRequests).toBe(0);
        expect(await page.getByTestId("pending").textContent()).toBe("");
    } finally { await page.close(); }
});

for (const reject of [false, true]) test(`message enters history only on admission, rejected=${reject}`, async () => {
    mode = "healthy"; rejectChat = reject;
    olderTurns = [{ ...turn, turnId: "old", reply: "旧回复" }];
    let release!: () => void; chatHold = new Promise<void>(resolve => { release = resolve; });
    const page = await open();
    try {
        const request = page.waitForRequest(value => value.url().endsWith("/assistant/chat"));
        await page.getByRole("button", { name: "发送", exact: true }).click(); await request;
        await expectOutput(page, "connection", "sending");
        expect(await page.getByTestId("pending").textContent()).toBe("hello");
        expect(await page.getByTestId("ids").textContent()).toBe("old");
        expect(await page.getByTestId("admissions").textContent()).toBe("0");
        release();
        if (reject) {
            await expectOutput(page, "busy", "false");
            expect(await page.getByTestId("ids").textContent()).toBe("old");
            expect(await page.getByTestId("admissions").textContent()).toBe("0");
        } else {
            await expectOutput(page, "ids", "old|t1");
            await expectOutput(page, "admissions", "1");
            stream!.enqueue(line({ type: "turn_end", ...turn })); stream!.close();
            await expectOutput(page, "busy", "false");
        }
        expect(chatRequests).toBe(1);
        expect(await page.getByTestId("pending").textContent()).toBe("");
    } finally { release(); await page.close(); }
});

test("recovering a missing newest turn keeps older history before it", async () => {
    olderTurns = [{ ...turn, turnId: "old-1", reply: "旧回复一" }, { ...turn, turnId: "old-2", reply: "旧回复二" }];
    const page = await open();
    try {
        await expectOutput(page, "ids", "old-1|old-2");
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await expectOutput(page, "connection", "recovering");
        active = false;
        await page.getByRole("button", { name: "读取", exact: true }).click();
        await expectOutput(page, "ids", "old-1|old-2|t1");
        expect(await page.getByTestId("reply").textContent()).toBe("旧回复一|旧回复二|部分回复");
        settled = true;
        await page.getByRole("button", { name: "读取", exact: true }).click();
        await expectOutput(page, "reply", "旧回复一|旧回复二|完整回复");
        expect(await page.getByTestId("ids").textContent()).toBe("old-1|old-2|t1");
        expect(chatRequests).toBe(1);
    } finally { await page.close(); }
});

test("admission header recovers original turn when session event was lost and acknowledges once", async () => {
    omitSession = true; olderTurns = [{ ...turn, turnId: "old", reply: "旧回复" }];
    const page = await open();
    try {
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await expectOutput(page, "connection", "recovering");
        await expectOutput(page, "admissions", "1");
        await expectOutput(page, "ids", "old|t1");
        settled = true;
        await page.getByRole("button", { name: "读取", exact: true }).click();
        await expectOutput(page, "busy", "false");
        await expectOutput(page, "reply", "旧回复|完整回复");
        expect(await page.getByTestId("admissions").textContent()).toBe("1");
        expect(chatRequests).toBe(1);
    } finally { await page.close(); }
});

for (const terminal of [false, true]) test(`history confirms ${terminal ? "finished" : "active"} request when admission header and session event were lost`, async () => {
    omitAdmission = true; omitSession = true;
    olderTurns = [{ ...turn, turnId: "old", reply: "旧回复" }];
    const page = await open(); holdHistory = true;
    try {
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await expectOutput(page, "connection", "recovering");
        await expectOutput(page, "admissions", "0");
        settled = terminal; holdHistory = false; releaseHistory?.();
        await expectOutput(page, "admissions", "1");
        await expectOutput(page, "ids", "old|t1");
        if (!terminal) {
            await expectOutput(page, "reply", "旧回复|部分回复");
            settled = true; await page.getByRole("button", { name: "读取", exact: true }).click();
        }
        await expectOutput(page, "busy", "false");
        await expectOutput(page, "reply", "旧回复|完整回复");
        expect(await page.getByTestId("error").textContent()).toBe("");
        expect(await page.getByTestId("admissions").textContent()).toBe("1");
        expect(chatRequests).toBe(1);
    } finally { releaseHistory?.(); await page.close(); }
});

test("unrelated active turn with identical text cannot acknowledge a missing request", async () => {
    omitAdmission = true; omitSession = true; historyRequestId = "other-request"; activeTurnId = "other-turn";
    const page = await open();
    try {
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await expectOutput(page, "connection", "recovering");
        expect(await page.getByTestId("admissions").textContent()).toBe("0");
        settled = true;
        await page.getByRole("button", { name: "读取", exact: true }).click();
        await expectOutput(page, "busy", "true");
        expect(await page.getByTestId("admissions").textContent()).toBe("0");
        historyRequestId = submittedRequestId;
        await page.getByRole("button", { name: "读取", exact: true }).click();
        await expectOutput(page, "busy", "false");
        await expectOutput(page, "ids", "t1");
        expect(await page.getByTestId("admissions").textContent()).toBe("1");
        expect(chatRequests).toBe(1);
    } finally { await page.close(); }
});

test("terminal event without session still acknowledges and settles exactly once", async () => {
    mode = "healthy"; omitSession = true; omitAdmission = true;
    const page = await open();
    try {
        const response = page.waitForResponse(value => value.url().endsWith("/assistant/chat"));
        await page.getByRole("button", { name: "发送", exact: true }).click(); await response;
        await expectOutput(page, "admissions", "0");
        stream!.enqueue(line({ type: "turn_end", ...turn })); stream!.close();
        await expectOutput(page, "busy", "false");
        await expectOutput(page, "reply", "完整回复");
        expect(await page.getByTestId("admissions").textContent()).toBe("1");
    } finally { await page.close(); }
});

test("attachment preparation terminal failure releases composer instead of awaiting forever", async () => {
    mode = "healthy";
    const page = await open();
    try {
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await expectOutput(page, "connection", "connected");
        stream!.enqueue(line({ type: "turn_end", ...turn, reply: "", error: "private decoder error", errorReason: "media_probe_failed", completedAt: "2026-10-20T13:05:00Z" }));
        stream!.close();
        await expectOutput(page, "busy", "false");
        await expectOutput(page, "connection", "idle");
        expect(await page.getByRole("button", { name: "发送", exact: true }).isEnabled()).toBe(true);
        expect(await page.getByTestId("error").textContent()).toBe("");
        expect(await page.getByTestId("admissions").textContent()).toBe("1");
        expect(chatRequests).toBe(1);
    } finally { await page.close(); }
});

test("slow healthy stream remains connected without a recovery warning", async () => {
    mode = "healthy";
    const page = await open();
    try {
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await expectOutput(page, "connection", "connected");
        await expectOutput(page, "busy", "true");
        await page.waitForTimeout(2200);
        expect(await page.getByTestId("error").textContent()).toBe("");
        expect(historyReads).toBe(1);
        stream!.enqueue(line({ type: "turn_end", ...turn })); stream!.close();
        await expectOutput(page, "reply", "完整回复");
        await expectOutput(page, "busy", "false");
        expect(chatRequests).toBe(1);
    } finally { await page.close(); }
});

test("interrupted observer preserves partial text and recovers automatically without resending", async () => {
    const page = await open();
    try {
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await expectOutput(page, "connection", "recovering");
        await expectOutput(page, "reply", "部分回复");
        expect(await page.getByTestId("error").textContent()).toBe("");
        expect(await page.getByRole("button", { name: "发送", exact: true }).isDisabled()).toBe(true);
        settled = true;
        await expectOutput(page, "reply", "完整回复");
        await expectOutput(page, "connection", "idle");
        await expectOutput(page, "busy", "false");
        expect(chatRequests).toBe(1);
    } finally { await page.close(); }
});

test("generation preparation returns settled generation context after observer interruption", async () => {
    const page = await open();
    try {
        await page.getByRole("button", { name: "准备生成", exact: true }).click();
        await expectOutput(page, "connection", "recovering");
        settled = true;
        await expectOutput(page, "prepared", "1");
        await expectOutput(page, "connection", "idle");
        await expectOutput(page, "busy", "false");
        expect(chatRequests).toBe(1);
    } finally { await page.close(); }
});

test("repeated failed reads surface an error and a confirmed active turn clears it", async () => {
    const page = await open(); historyFailures = 3;
    try {
        await Promise.all([page.waitForResponse(response => response.url().includes("/assistant/history") && response.status() === 503), page.getByRole("button", { name: "发送", exact: true }).click()]);
        await expectOutput(page, "reply", "部分回复");
        for (let remaining = 2; remaining >= 1; remaining--) {
            await Promise.all([page.waitForResponse(response => response.url().includes("/assistant/history") && response.status() === 503), page.getByRole("button", { name: "读取", exact: true }).click()]);
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
        }
        await expectOutput(page, "error", "暂时无法读取处理状态，正在继续尝试。请勿重复发送，可稍后重新读取。");
        await page.getByRole("button", { name: "读取", exact: true }).click();
        await expectOutput(page, "error", "");
        expect(await page.getByTestId("connection").textContent()).toBe("recovering");
        settled = true;
        await page.getByRole("button", { name: "读取", exact: true }).click();
        await expectOutput(page, "busy", "false");
        expect(chatRequests).toBe(1);
    } finally { await page.close(); }
});

test("late history cannot overwrite a newly selected conversation", async () => {
    const page = await open();
    try {
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await expectOutput(page, "reply", "部分回复");
        holdHistory = true;
        await page.getByRole("button", { name: "读取", exact: true }).click();
        await page.waitForTimeout(100);
        await page.getByRole("button", { name: "切换", exact: true }).click();
        await expectOutput(page, "reply", "新会话");
        holdHistory = false; settled = true; releaseHistory?.();
        await page.waitForTimeout(100);
        expect(await page.getByTestId("reply").textContent()).toBe("新会话");
        expect(await page.getByTestId("busy").textContent()).toBe("false");
    } finally { releaseHistory?.(); await page.close(); }
});

test("missing result remains unknown and blocks duplicate submission", async () => {
    const page = await open();
    try {
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await expectOutput(page, "reply", "部分回复");
        active = false;
        for (let i = 0; i < 3; i++) {
            await Promise.all([page.waitForResponse(response => response.url().includes("/assistant/history")), page.getByRole("button", { name: "读取", exact: true }).click()]);
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
        }
        await expectOutput(page, "error", "暂未确认这条消息的处理结果，正在继续核对。请勿重复发送，可稍后重新读取。");
        expect(await page.getByTestId("busy").textContent()).toBe("true");
        expect(chatRequests).toBe(1);
    } finally { await page.close(); }
});

test("stop while recovering waits for the persisted terminal result", async () => {
    const page = await open();
    try {
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await expectOutput(page, "connection", "recovering");
        await page.getByRole("button", { name: "停止", exact: true }).click();
        await expectOutput(page, "reply", "完整回复");
        await expectOutput(page, "connection", "idle");
        expect(await page.getByTestId("busy").textContent()).toBe("false");
        expect(chatRequests).toBe(1);
    } finally { await page.close(); }
});

test("stop on a healthy stream aborts observation and reads the persisted terminal result", async () => {
    mode = "healthy";
    const page = await open();
    try {
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await expectOutput(page, "connection", "connected");
        await page.getByRole("button", { name: "停止", exact: true }).click();
        await expectOutput(page, "reply", "完整回复");
        await expectOutput(page, "busy", "false");
        expect(chatRequests).toBe(1);
        expect(cancelled).toBe(true);
    } finally { await page.close(); }
});
