import { useState } from "react";
import { createRoot } from "react-dom/client";
import { App, ConfigProvider } from "antd";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AssistantComposer } from "@/components/assistant/assistant-composer";
import { ModelCapabilityEditor } from "@/components/model-capability-editor";
import { defaultModelCapabilityConfig, type ModelCapabilityConfig } from "@/lib/model-capabilities";
import { getAntThemeConfig } from "@/lib/app-theme";
import { applySkinTheme, DEFAULT_CLASSIC_SKIN } from "@/lib/skin-themes";
import { createModelChannel, defaultConfig, normalizeConfigSnapshot, useConfigStore } from "@/stores/use-config-store";
import type { AssistantContextUsage } from "@/services/api/agent-assistant";
import "@/pages/canvas/canvas-assistant-sidebar.css";
import "@/pages/create/creation-chat.css";

const params = new URLSearchParams(location.search);
const dark = params.has("dark");
const config = normalizeConfigSnapshot({ config: { ...defaultConfig, channels: [createModelChannel({
    id: "fixture", name: "测试渠道", models: ["default-text", "wide-text"], modelProfiles: [
        { model: "default-text", capability: "text", protocol: "chat-completion" },
        { model: "wide-text", capability: "text", protocol: "chat-completion", capabilityConfig: { version: 1,
            text: { ...defaultModelCapabilityConfig("chat-completion").text!, contextWindow: 256000, maxOutputTokens: 32000 } } },
    ],
})], textModel: "fixture::default-text" } }).config;
useConfigStore.getState().replaceConfig(config);
applySkinTheme(DEFAULT_CLASSIC_SKIN, dark ? "dark" : "light");
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const measured: AssistantContextUsage = { sessionId: "fixture-session", modelId: "default-text", usedTokens: 64000,
    contextWindow: 128000, outputReserveTokens: 16384, estimated: true };

function Harness() {
    const [usage, setUsage] = useState<AssistantContextUsage | null>(measured);
    const [busy, setBusy] = useState(false);
    const [value, setValue] = useState("");
    const [capability, setCapability] = useState<ModelCapabilityConfig>(defaultModelCapabilityConfig("chat-completion"));
    return <ConfigProvider theme={getAntThemeConfig(dark, DEFAULT_CLASSIC_SKIN)}><App><QueryClientProvider client={client}><MemoryRouter>
        <nav style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button onClick={() => setUsage(null)}>清空用量</button>
            <button onClick={() => setUsage(measured)}>恢复用量</button>
            <button onClick={() => setUsage({ ...measured, usedTokens: 120000 })}>接近上限</button>
            <button onClick={() => setUsage({ ...measured, usedTokens: 16000 })}>整理上下文</button>
            <button onClick={() => useConfigStore.getState().updateConfig("assistantModel", "fixture::wide-text")}>选择大窗口</button>
            <button onClick={() => setBusy(previous => !previous)}>切换运行状态</button>
        </nav>
        {params.has("settings") ? <ModelCapabilityEditor capability="text" protocol="chat-completion" section="protocol" value={capability} onChange={next => {
            setCapability(next);
            const current = useConfigStore.getState().config;
            useConfigStore.getState().updateConfig("channels", current.channels.map(channel => ({ ...channel,
                modelProfiles: channel.modelProfiles?.map(profile => profile.model === "default-text" ? { ...profile, capabilityConfig: next } : profile) })));
        }} /> : null}
        <main className="canvas-assistant-sidebar" style={{ position: "fixed", bottom: 16, right: 16, width: "min(620px, calc(100vw - 32px))", height: "auto" }}>
            <AssistantComposer contextUsage={usage} value={value} onChange={setValue} onSend={() => {}} onStop={() => {}}
                streaming={busy} disabled={false} references={[]} selectedCount={0} selectionAttached={false} onDetachSelection={() => {}}
                onFiles={() => {}} onOpenSkills={() => {}} includeAssetLibrary={false} layout={params.has("chat") ? "chat" : "sidebar"} />
        </main>
    </MemoryRouter></QueryClientProvider></App></ConfigProvider>;
}
createRoot(document.getElementById("root")!).render(<Harness />);
