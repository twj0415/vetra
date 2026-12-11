import { createRoot } from "react-dom/client";
import { useState } from "react";
import { AssistantComposer } from "@/components/assistant/assistant-composer";
import { App, ConfigProvider } from "antd";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CreatePage from "@/pages/create";
import SettingsPage from "@/pages/settings";
import { configureApiRuntime } from "./browser-api-runtime";
import { getAntThemeConfig, getWorkspaceAntThemeConfig } from "@/lib/app-theme";
import { createModelChannel, defaultConfig, normalizeConfigSnapshot, useConfigStore } from "@/stores/use-config-store";
import { commitModelConfig, hydrateModelConfig } from "@/services/model-config-repository";

const params = new URLSearchParams(location.search), dark = params.has("dark");
const fixtureConfig = (window as typeof window & { creationFixtureConfig?: Partial<typeof defaultConfig> }).creationFixtureConfig || {};
document.documentElement.classList.toggle("dark", dark);
document.body.classList.add("app-user-overlays", "app-product-overlays");
configureApiRuntime(location.origin + "/api", "fixture");
await hydrateModelConfig();
useConfigStore.getState().replaceConfig(normalizeConfigSnapshot({ config: { ...defaultConfig, channels: [createModelChannel({ id: "studio", name: "创作渠道", baseUrl: "https://fixture.example", apiKey: "fixture", models: ["chat", "chat-alternate", "image", "video"], modelProfiles: [
    { model: "chat", capability: "text", protocol: "chat-completion" },
    { model: "chat-alternate", capability: "text", protocol: "chat-completion" },
    { model: "image", capability: "image", protocol: "openai-image" },
    { model: "video", capability: "video", protocol: "sora" },
] })], assistantModel: "studio::chat", textModel: "studio::chat", imageModel: "studio::image", videoModel: "studio::video", size: "16:9", ...fixtureConfig } }).config);
useConfigStore.subscribe((state, previous) => { if (state.config !== previous.config) void commitModelConfig(state.config); });
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function RouteProbe() {
    const route = useLocation(), navigate = useNavigate();
    Object.assign(window, { creationPreferenceFixture: { navigate, config: () => useConfigStore.getState().config, updateConfig: useConfigStore.getState().updateConfig } });
    return <output hidden data-creation-route>{route.pathname + route.search}</output>;
}
function SidebarComposer() {
    const [value, setValue] = useState(""), [files, setFiles] = useState<string[]>([]), [sent, setSent] = useState(0);
    return <div className="canvas-assistant-sidebar" style={{ width: "100%", height: "100dvh", display: "flex", flexDirection: "column" }}>
        <h2>画布输入框</h2><p role="status">已接收文件：{files.join("、")}</p><p>发送次数：{sent}</p>
        <AssistantComposer value={value} onChange={setValue} onSend={() => setSent(value => value + 1)} onStop={() => {}} streaming={false} disabled={false} references={[]} selectedCount={0} selectionAttached={false} onDetachSelection={() => {}} onFiles={incoming => setFiles(previous => [...previous, ...incoming.map(file => file.name)])} />
    </div>;
}
createRoot(document.getElementById("root")!).render(<ConfigProvider theme={{ ...getAntThemeConfig(dark), ...getWorkspaceAntThemeConfig() }}><App><QueryClientProvider client={client}><MemoryRouter initialEntries={[params.has("home") ? "/create" : "/create?conversation=creation-A"]}><RouteProbe /><div className="app-user-workspace app-product-workspace" style={{ height: "100dvh", overflow: "hidden" }}>{params.has("sidebar") ? <SidebarComposer /> : <Routes><Route path="/settings" element={<SettingsPage />} /><Route path="*" element={<CreatePage />} /></Routes>}</div></MemoryRouter></QueryClientProvider></App></ConfigProvider>);
