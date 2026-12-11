export type RuntimeBootstrap = Readonly<{
    epoch: number;
    workspaceId: string;
    baseURL: string;
    launchToken: string;
    uiBootstrapToken: string;
}>;

type RuntimeSession = RuntimeBootstrap & { signal: AbortSignal };
type ConnectionState = "starting" | "ready" | "recovering" | "unavailable" | "closing";

export function parseRuntimeBootstrap(value: unknown): RuntimeBootstrap {
    if (!value || typeof value !== "object") throw new Error("桌面会话无效");
    const { epoch, workspaceId, baseURL, launchToken, uiBootstrapToken } = value as RuntimeBootstrap;
    if (!Number.isSafeInteger(epoch) || epoch < 1 || epoch > 0x7fffffff
        || typeof workspaceId !== "string" || !workspaceId || workspaceId.length > 128
        || typeof baseURL !== "string" || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/api$/u.test(baseURL)
        || typeof launchToken !== "string" || !/^[a-f0-9]{64}$/u.test(launchToken)
        || typeof uiBootstrapToken !== "string" || !/^[a-f0-9]{64}$/u.test(uiBootstrapToken)) {
        throw new Error("桌面会话无效");
    }
    if (new URL(baseURL).href !== baseURL) throw new Error("桌面 API 地址无效");
    return Object.freeze({ epoch, workspaceId, baseURL, launchToken, uiBootstrapToken });
}

export class DesktopRuntimeSession {
    #current?: { value: RuntimeSession; lifetime: AbortController };
    #epoch = 0;
    #workspaceId?: string;
    #state: ConnectionState = "starting";
    #listeners = new Set<() => void>();

    getState = () => this.#state;
    getEpoch = () => this.#current?.value.epoch ?? 0;

    subscribe = (listener: () => void) => {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    };

    #publish(state: ConnectionState) {
        this.#state = state;
        for (const listener of this.#listeners) listener();
    }

    install(value: unknown) {
        const bootstrap = parseRuntimeBootstrap(value);
        if (bootstrap.epoch <= this.#epoch) throw new Error("桌面会话代次未递增");
        if (this.#workspaceId !== undefined && bootstrap.workspaceId !== this.#workspaceId) {
            throw new Error("桌面工作区身份已改变");
        }
        const old = this.#current;
        const lifetime = new AbortController();
        this.#epoch = bootstrap.epoch;
        this.#workspaceId = bootstrap.workspaceId;
        this.#current = { lifetime, value: Object.freeze({ ...bootstrap, signal: lifetime.signal }) };
        old?.lifetime.abort();
        this.#publish("ready");
        return this.#current.value;
    }

    invalidate(state: "recovering" | "unavailable" | "closing" = "unavailable") {
        const current = this.#current;
        this.#current = undefined;
        current?.lifetime.abort();
        if (this.#state !== state) this.#publish(state);
    }

    capture(): RuntimeSession {
        if (!this.#current) throw new DOMException("桌面后端未就绪", "AbortError");
        return this.#current.value;
    }

    async waitUntilReady(signal: AbortSignal): Promise<void> {
        signal.throwIfAborted();
        if (this.#state === "ready") return;
        await new Promise<void>((resolve, reject) => {
            const finish = (error?: unknown) => {
                unsubscribe();
                signal.removeEventListener("abort", abort);
                if (error !== undefined) reject(error);
                else resolve();
            };
            const abort = () => finish(signal.reason);
            const check = () => {
                if (this.#state === "ready") finish();
                if (this.#state === "unavailable" || this.#state === "closing") {
                    finish(new Error("桌面后端不可用，任务监听已停止"));
                }
            };
            const unsubscribe = this.subscribe(check);
            signal.addEventListener("abort", abort, { once: true });
            check();
        });
    }
}

export const desktopRuntimeSession = new DesktopRuntimeSession();

export function resolveDesktopEndpoint(session: Pick<RuntimeBootstrap, "baseURL">, path: string): string {
    if (!path.startsWith("/") || path.startsWith("//") || /[\\#\u0000-\u0020]/u.test(path)) {
        throw new Error("桌面 API 路径无效");
    }
    const base = new URL(session.baseURL);
    const url = new URL(`${base.pathname}${path}`, base.origin);
    if (url.origin !== base.origin || !url.pathname.startsWith(`${base.pathname}/`) || /%2f|%5c/iu.test(url.pathname)) {
        throw new Error("桌面 API 路径无效");
    }
    return url.href;
}

export function desktopRequestHeaders(session: RuntimeBootstrap, headers: Headers) {
    headers.set("X-Desktop-Token", session.launchToken);
    headers.set("X-vetra-UI-Bootstrap", session.uiBootstrapToken);
    return headers;
}
