import { useState } from "react";
import { createRoot } from "react-dom/client";
import { App, ConfigProvider } from "antd";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ModelPicker } from "@/components/model-picker";
import { ChannelModelSelect } from "@/components/channel-model-select";
import { channelModelOptions } from "@/lib/model-picker-options";
import "@/pages/create/creation-chat.css";
import { getAntThemeConfig } from "@/lib/app-theme";
import { applySkinTheme, DEFAULT_CLASSIC_SKIN } from "@/lib/skin-themes";
import { createModelChannel, defaultConfig, normalizeConfigSnapshot, useConfigStore } from "@/stores/use-config-store";

const config = normalizeConfigSnapshot({ config: { ...defaultConfig, channels: [
    createModelChannel({ id: "a", name: "渠道 A", models: ["chat-1", "image-1"], modelProfiles: [
        { model: "chat-1", displayName: "对话模型", capability: "text", protocol: "chat-completion" },
        { model: "image-1", displayName: "同名生图模型", capability: "image", protocol: "openai-image" },
    ] }),
    createModelChannel({ id: "b", name: "渠道 B", models: ["chat-1", "image-1", ...Array.from({ length: 40 }, (_, i) => `image-${i + 2}`)], modelProfiles: [
        { model: "chat-1", displayName: "对话模型", capability: "text", protocol: "chat-completion" },
        ...Array.from({ length: 41 }, (_, i) => ({ model: `image-${i + 1}`, displayName: i ? `绘图模型 ${i + 1}` : "同名生图模型", capability: "image" as const, protocol: "openai-image" as const })),
    ] }),
], textModel: "a::chat-1", imageModel: "a::image-1", assistantModel: "" } }).config;
useConfigStore.getState().replaceConfig(config);
const client = new QueryClient();
function Harness() {
    const [selected, setSelected] = useState(config.imageModel);
    const [bottomSelected, setBottomSelected] = useState("b::image-1");
    const dark = new URLSearchParams(location.search).has("dark");
    applySkinTheme(DEFAULT_CLASSIC_SKIN, dark ? "dark" : "light");
    return <ConfigProvider theme={getAntThemeConfig(dark, DEFAULT_CLASSIC_SKIN)}><App><QueryClientProvider client={client}>
        <main style={{ padding: 16, maxWidth: 600 }}>
            <ModelPicker config={config} value={selected} capability="image" onChange={setSelected} />
            <output data-testid="selected-model">{selected}</output>
            <div style={{ position: "fixed", bottom: 24, left: 16, right: 16 }}>
                <ChannelModelSelect aria-label="底部模型" placement="topLeft" value={bottomSelected}
                    groups={channelModelOptions(config, config.models)} popupClassName="creation-popup-surface bottom-model-popup" onChange={setBottomSelected} />
                <output data-testid="bottom-selected-model">{bottomSelected}</output>
            </div>
        </main>
    </QueryClientProvider></App></ConfigProvider>;
}
createRoot(document.getElementById("root")!).render(<Harness />);
