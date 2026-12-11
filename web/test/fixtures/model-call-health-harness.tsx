import { useState } from "react";
import { createRoot } from "react-dom/client";
import { App, ConfigProvider } from "antd";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ChannelModelSelect } from "@/components/channel-model-select";
import { ModelPicker } from "@/components/model-picker";
import { channelModelOptions } from "@/lib/model-picker-options";
import { getAntThemeConfig } from "@/lib/app-theme";
import { applySkinTheme, DEFAULT_CLASSIC_SKIN } from "@/lib/skin-themes";
import { createModelChannel, defaultConfig, normalizeConfigSnapshot, useConfigStore } from "@/stores/use-config-store";

const params = new URLSearchParams(location.search);
const dark = params.has("dark");
const models = Array.from({ length: params.has("long") ? 18 : 2 }, (_, index) => `image-${index + 1}`);
const config = normalizeConfigSnapshot({ config: { ...defaultConfig, channels: [
    createModelChannel({ id: "a", name: "测试渠道", models, modelProfiles: models.map(model => ({
        model, displayName: model, capability: "image" as const, protocol: "openai-image" as const,
    })) }),
], imageModel: "a::image-2" } }).config;
useConfigStore.getState().replaceConfig(config);
applySkinTheme(DEFAULT_CLASSIC_SKIN, dark ? "dark" : "light");
const client = new QueryClient();

function Harness() {
    const [value, setValue] = useState(config.imageModel);
    return <ConfigProvider theme={getAntThemeConfig(dark, DEFAULT_CLASSIC_SKIN)}><App><QueryClientProvider client={client}>
        <main style={{ position: "fixed", bottom: 24, left: 24, right: 24, padding: 12, background: "var(--user-surface-raised)" }}>
            {params.has("picker") ? <ModelPicker config={config} value={value} capability="image" onChange={setValue} />
                : <ChannelModelSelect aria-label="模型" groups={channelModelOptions(config, config.models)} value={value} onChange={setValue} placement="topLeft" />}
            <output>{value}</output>
        </main>
    </QueryClientProvider></App></ConfigProvider>;
}

createRoot(document.getElementById("root")!).render(<Harness />);
