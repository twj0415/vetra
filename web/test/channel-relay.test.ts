import { afterEach, expect, test } from "bun:test";

import { channelRequest } from "../src/services/api/custom-channel-relay";
import { backendProviderConfig } from "../src/services/api/generation-task";
import { createModelChannel, defaultConfig, systemProxyChannelId } from "../src/stores/use-config-store";

const originalWindow = globalThis.window;

afterEach(() => {
    if (originalWindow) globalThis.window = originalWindow;
    else Reflect.deleteProperty(globalThis, "window");
});

function stubLocation(location: { protocol: string; hostname?: string }) {
    const desktopWindow = new EventTarget();
    Object.defineProperty(desktopWindow, "location", {
        configurable: true,
        value: { hostname: "", ...location },
    });
    globalThis.window = desktopWindow as Window & typeof globalThis;
}

const ordinaryChannel = {
    baseUrl: "https://api.example.com",
    apiKey: "user-key",
    apiFormat: "openai" as const,
    headers: [{ name: "X-Test", value: "desktop" }],
};


function expectBackendRelay(request: ReturnType<typeof channelRequest>, upstreamUrl: string, baseUrl: string) {
    expect(request.url).toBe("/api/ai/custom");
    expect(request.credentials).toBe("include");
    expect(request.headers["x-canvas-upstream-url"]).toBe(upstreamUrl);
    expect(request.headers["x-canvas-upstream-base-url"]).toBe(new URL(baseUrl).toString());
}






test("Desktop ordinary custom channels are backend-relayed for CORS", () => {
    stubLocation({ protocol: "http:", hostname: "tauri.localhost" });
    const request = channelRequest(ordinaryChannel, "https://api.example.com/v1/models", { Accept: "application/json" });
    expectBackendRelay(request, "https://api.example.com/v1/models", "https://api.example.com");
    expect(request.headers.authorization).toBe("Bearer user-key");
    expect(request.headers["x-test"]).toBeUndefined();
    expect(request.headers["x-canvas-upstream-headers"]).toBeTruthy();
});



test("system proxy detection requires an explicit proxy path", () => {
    for (const [baseUrl, expected] of [
        ["/api/ai/system/channel-1", "channel-1"],
        ["https://canvas.example.com/api/ai/system/channel-2", "channel-2"],
        ["/api/ai/system/channel-3/?view=1#settings", "channel-3"],
        ["https://metaso.cn/api/minimax", ""],
        ["https://gateway.example.com/api/custom", ""],
        ["https://gateway.example.com/api/v1", ""],
        ["/api/channel-1", ""],
        ["https://canvas.example.com/api/channel-1", ""],
        ["https://gateway.example.com/v1?next=/api/ai/system/channel-1", ""],
        ["/api/ai/system/", ""],
        ["/api/ai/system/channel-1/models", ""],
        ["/api/ai/system/channel%2Fmodels", ""],
        ["/api/ai/system/channel%5Cmodels", ""],
    ]) {
        expect(systemProxyChannelId(baseUrl)).toBe(expected);
    }
});

test("custom API paths retain the selected model and use the backend relay", () => {
    stubLocation({ protocol: "http:", hostname: "tauri.localhost" });
    const channel = createModelChannel({
        id: "metaso", name: "秘塔", scope: "user", baseUrl: "https://metaso.cn/api/minimax",
        apiKey: "test-key", apiFormat: "openai", models: ["MiniMax-H3"],
        modelProfiles: [{ model: "MiniMax-H3", capability: "video", protocol: "minimax-video" }],
    });
    const config = { ...defaultConfig, channels: [channel], model: "metaso::MiniMax-H3" };
    const provider = backendProviderConfig(config, "video");
    expect(provider).toMatchObject({
        channelId: "", model: "MiniMax-H3", interfaceType: "minimax-video",
        baseUrl: channel.baseUrl, apiKey: "test-key",
    });
    const upstreamUrl = `${channel.baseUrl}/v2/video_generation`;
    const request = channelRequest({ ...config, ...provider }, upstreamUrl);
    expectBackendRelay(request, upstreamUrl, channel.baseUrl);
    expect(request.headers.authorization).toBe("Bearer test-key");
});

test("lookalike enterprise hosts are not treated as the managed origin", () => {
    stubLocation({ protocol: "http:" });
    const request = channelRequest(
        {
            baseUrl: "https://gateway.example.com.attacker.example",
            apiKey: "user-key",
            apiFormat: "openai",
        },
        "https://gateway.example.com.attacker.example/v1/models",
    );
    expectBackendRelay(request, "https://gateway.example.com.attacker.example/v1/models", "https://gateway.example.com.attacker.example");
    expect(request.credentials).toBe("include");

    expect(request.headers.authorization).toBe("Bearer user-key");
});
