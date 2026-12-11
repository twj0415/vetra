import { chromium } from "playwright";

const baseURL = process.env.VETRA_URL || "http://127.0.0.1:3000";
const browserPath = process.env.VETRA_CHROMIUM_PATH;
const routes = ["/", "/create", "/canvas", "/assets", "/tasks", "/settings?section=models", "/projects"];
const localApiPrefixes = [
    "/api/workspace",
    "/api/openapi.yaml",
    "/api/health",
    "/api/system/version",
    "/api/projects",
    "/api/project-folders",
    "/api/resources",
    "/api/tasks",
    "/api/skills",
    "/api/plugins",
    "/api/style-profiles",
    "/api/agent",
    "/api/creation",
    "/api/canvas-projects",
    "/api/voice-profiles",
    "/api/features",
];
const failures = [];
const report = [];
const browser = await chromium.launch({
    headless: true,
    ...(browserPath ? { executablePath: browserPath } : {}),
});
const context = await browser.newContext({ viewport: { width: 1470, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();
page.setDefaultTimeout(10_000);

function isLocalOrigin(origin) {
    if (origin === new URL(baseURL).origin) return true;
    const hostname = new URL(origin).hostname;
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function isAllowedLocalApiPath(pathname) {
    return localApiPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function requestSummary(request) {
    const url = new URL(request.url());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return { method: request.method(), origin: url.origin, path: url.pathname };
}

function recordRequests(requests, route) {
    const networkRequests = requests.map(requestSummary).filter(Boolean);
    const apiRequests = networkRequests.filter(({ path }) => path.startsWith("/api/"));
    const externalRequests = networkRequests.filter(({ origin }) => !isLocalOrigin(origin));
    const unexpectedApiRequests = apiRequests.filter(({ path }) => !isAllowedLocalApiPath(path));

    report.push({ route, apiRequests, externalRequests });
    if (externalRequests.length) failures.push(`${route}: unexpected external requests were observed`);
    if (unexpectedApiRequests.length) failures.push(`${route}: API requests fell outside the local API boundary`);
}

try {
    for (const route of routes) {
        const requests = [];
        const listener = (request) => requests.push(request);
        page.on("request", listener);
        await page.goto(new URL(route, baseURL).toString(), { waitUntil: "domcontentloaded" });
        await page.waitForSelector(".app-user-workspace");
        await page.waitForTimeout(300);
        page.off("request", listener);
        recordRequests(requests, route);
    }

} finally {
    await browser.close();
}

console.log(JSON.stringify({ checkedRoutes: report.length, failures, report }, null, 2));
if (failures.length) process.exit(1);
console.log(`Local workspace network check passed for ${report.length} routes.`);
