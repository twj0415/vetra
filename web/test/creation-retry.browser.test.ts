import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";

let browser: Browser, server: ReturnType<typeof Bun.serve>;
const original = {turnId: 'first', logicalTurnId: 'first', userText: 'original prompt', selectedNodeIds: [], reply: '', toolCalls: [], proposals: [], change: null, error: 'failed', errorReason: 'model_unavailable', cancelled: false, createdAt: '2026-10-20'};
let current: typeof original & { retryOfTurnId?: string } = {...original}, active: typeof current | null = null, attempts = 0;
let laterTurn: typeof original | undefined, holdAttempt = false, finishAttempt: (() => void) | undefined;
let behavior: "normal" | "rejected" | "interrupted" = "normal";
const requests: Record<string, unknown>[] = [];
const line = (value: unknown) => new TextEncoder().encode(JSON.stringify(value) + String.fromCharCode(10));
const ok = (data: unknown) => Response.json({code: 0, data});

beforeAll(async () => {
    const build = await Bun.build({entrypoints: [import.meta.dir + '/fixtures/creation-session-harness.tsx'], target: 'browser', define: {
        'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true', 'import.meta.env.MODE': '"production"',
        'import.meta.env.VITE_CANVAS_LOCAL_MODE': '"true"', 'import.meta.env.VITE_CANVAS_BACKEND_URL': '"/api"', 'process.env.NODE_ENV': '"production"',
    }, plugins: [{name: 'source', setup(builder) {
        builder.onResolve({filter: new RegExp('^@/')}, args => ({path: Bun.resolveSync('../src/' + args.path.slice(2), import.meta.dir)}));
    }}]});
    if (!build.success) throw new Error(build.logs.join(String.fromCharCode(10)));
    const js = await build.outputs.find(output => output.path.endsWith('.js'))!.text();
    server = Bun.serve({port: 0, async fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === '/harness.js') return new Response(js, {headers: {'content-type': 'application/javascript'}});
        if (path.endsWith('/assistant/ui-session')) return ok({token: 'fixture', expiresAt: '2099-01-01T00:00:00Z'});
        if (path.endsWith('/assistant/status')) return ok({available: true});
        if (path.endsWith('/assistant/history')) return ok({sessionId: 's1', turns: [current, ...laterTurn ? [laterTurn] : []], active: active && {...active, status: 'running'}});
        if (path.endsWith('/assistant/steer')) return ok({accepted: true});
        if (path.endsWith('/assistant/chat')) {
            const request = await req.json() as Record<string, unknown>;
            requests.push(request);
            if (behavior === "rejected") return Response.json({code: 409, reason: "retry_turn_superseded"}, {status: 409, headers: {"X-vetra-Turn-Admission": "rejected"}});
            const turnId = 'attempt-' + ++attempts;
            active = {...current, turnId, retryOfTurnId: String(request.retryOfTurnId)};
            const body = new ReadableStream<Uint8Array>({async start(controller) {
                controller.enqueue(line({type: 'session', sessionId: 's1', turnId}));
                if (holdAttempt) await new Promise<void>(resolve => { finishAttempt = resolve; });
                else await new Promise(resolve => setTimeout(resolve, 150));
                current = {...original, turnId, retryOfTurnId: String(request.retryOfTurnId)}; active = null;
                if (behavior !== "interrupted") controller.enqueue(line({...current, type: 'turn_end'}));
                controller.close();
            }});
            return new Response(body, {headers: {'content-type': 'application/x-ndjson', 'X-vetra-Turn-Admission': 'admitted', 'X-vetra-Turn-Id': turnId}});
        }
        if (path.startsWith('/api/')) return ok({});
        return new Response('<html><div id="root"></div><script type="module" src="/harness.js"></script></html>', {headers: {'content-type': 'text/html'}});
    }});
    const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({executablePath, headless: true});
}, 60000);
afterAll(async () => {await browser?.close(); server?.stop(true);});

test('repeated retries and history refresh replace the same user record', async () => {
    const page = await browser.newPage();
    const output = (name: string) => page.locator(`[data-testid="${name}"]`);
    try {
        await page.goto(server.url.toString());
        await page.waitForFunction(() => document.querySelector('[data-testid="loading"]')?.textContent === 'false');
        for (let attempt = 1; attempt <= 3; attempt++) {
            await page.getByRole('button', {name: '重试', exact: true}).click();
            await page.waitForFunction(() => document.querySelector('[data-testid="connection"]')?.textContent === 'connected');
            expect(await output('count').textContent()).toBe('1');
            await page.getByRole('button', {name: '读取', exact: true}).click();
            await page.waitForFunction(() => document.querySelector('[data-testid="busy"]')?.textContent === 'false');
            expect(await output('ids').textContent()).toBe('attempt-' + attempt);
            expect(await output('logical-ids').textContent()).toBe('first');
            expect(await output('count').textContent()).toBe('1');
        }
        expect(requests.map(request => request.retryOfTurnId)).toEqual(['first', 'attempt-1', 'attempt-2']);
        expect(requests.every(request => request.message === 'original prompt')).toBe(true);
        await page.reload();
        await page.waitForFunction(() => document.querySelector('[data-testid="loading"]')?.textContent === 'false');
        expect(await output('count').textContent()).toBe('1');
        expect(await output('ids').textContent()).toBe('attempt-3');
    } finally {await page.close();}
});

test('a rejected retry preserves the original failed record and unlocks the input', async () => {
    behavior = "rejected"; current = {...original}; active = null;
    const page = await browser.newPage();
    try {
        await page.goto(server.url.toString());
        await page.waitForFunction(() => document.querySelector('[data-testid="loading"]')?.textContent === 'false');
        const previousRequests = requests.length;
        await page.getByRole('button', {name: '重试', exact: true}).click();
        await page.waitForFunction(() => document.querySelector('[data-testid="busy"]')?.textContent === 'false');
        expect(requests.length).toBe(previousRequests + 1);
        expect(await page.getByTestId('ids').textContent()).toBe('first');
        expect(await page.getByTestId('count').textContent()).toBe('1');
        expect(await page.getByTestId('pending').textContent()).toBe('');
    } finally { behavior = "normal"; await page.close(); }
});

test('a lost retry stream reconciles its receipt without adding a record or resending', async () => {
    behavior = "interrupted"; current = {...original}; active = null;
    const page = await browser.newPage();
    try {
        await page.goto(server.url.toString());
        await page.waitForFunction(() => document.querySelector('[data-testid="loading"]')?.textContent === 'false');
        const previousRequests = requests.length;
        await page.getByRole('button', {name: '重试', exact: true}).click();
        await page.waitForFunction(() => document.querySelector('[data-testid="busy"]')?.textContent === 'false');
        expect(requests.length).toBe(previousRequests + 1);
        expect(await page.getByTestId('ids').textContent()).toBe('attempt-' + attempts);
        expect(await page.getByTestId('logical-ids').textContent()).toBe('first');
        expect(await page.getByTestId('count').textContent()).toBe('1');
    } finally { behavior = "normal"; await page.close(); }
});

test("retrying an earlier message preserves its position and supplement target after refresh", async () => {
    current = { ...original }; active = null; holdAttempt = true;
    laterTurn = { ...original, turnId: "later", logicalTurnId: "later", userText: "later prompt", error: "", reply: "later reply" };
    const page = await browser.newPage();
    try {
        await page.goto(server.url.toString());
        await page.waitForFunction(() => document.querySelector('[data-testid="loading"]')?.textContent === "false");
        await page.getByRole("button", { name: "重试", exact: true }).click();
        await page.waitForFunction(() => document.querySelector('[data-testid="connection"]')?.textContent === "connected");
        const attemptId = "attempt-" + attempts;
        expect(await page.getByTestId("ids").textContent()).toBe(attemptId + "|later");
        expect(await page.getByTestId("active-id").textContent()).toBe(attemptId);
        await page.getByRole("button", { name: "补充", exact: true }).click();
        await page.waitForFunction(() => Boolean(document.querySelector('[data-testid="supplement-turns"]')?.textContent));
        expect(await page.getByTestId("supplement-turns").textContent()).toBe(attemptId);
        await page.reload();
        await page.waitForFunction(() => document.querySelector('[data-testid="loading"]')?.textContent === "false");
        expect(await page.getByTestId("count").textContent()).toBe("2");
        expect(await page.getByTestId("ids").textContent()).toBe(attemptId + "|later");
        expect(await page.getByTestId("active-id").textContent()).toBe(attemptId);
        finishAttempt?.();
        await page.getByRole("button", { name: "读取", exact: true }).click();
        await page.waitForFunction(() => document.querySelector('[data-testid="busy"]')?.textContent === "false");
        expect(await page.getByTestId("ids").textContent()).toBe(attemptId + "|later");
    } finally { finishAttempt?.(); holdAttempt = false; laterTurn = undefined; await page.close(); }
});
