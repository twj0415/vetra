import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App, ConfigProvider } from "antd";
import { getAntThemeConfig } from "../../src/lib/app-theme";
import { ModelServiceEditor } from "../../src/pages/settings/model-service-editor";
import { createModelChannel, defaultConfig, useConfigStore, type ModelChannel } from "../../src/stores/use-config-store";
import { ensureModelProfilesWithUiDefaults } from "../../src/lib/model-protocols";
import { AgentSettingsPane } from "../../src/pages/settings/agent-settings-pane";
import { CreationSettingsPane } from "../../src/pages/settings/creation-settings-pane";
import { useSettingsAutosave } from "../../src/pages/settings/use-settings-autosave";
import { commitModelConfig, hydrateModelConfig } from "../../src/services/model-config-repository";

function Preferences() {
    const config = useConfigStore((state) => state.config);
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const autosave = useSettingsAutosave();
    return <div className="settings-page app-user-workspace"><div className="settings-card-stack" style={{ maxWidth: 820, margin: "24px auto" }}>
        <AgentSettingsPane config={config} saveState={autosave.states.assistant} onRetry={autosave.retry} onChange={(key, value) => autosave.change("assistant", key === "agentThinkingLevel" ? "思考等级" : "Skill 加载策略", () => updateConfig(key, value))} />
        <CreationSettingsPane />
    </div></div>;
}

function PreferencesHarness() {
    const [ready, setReady] = useState(false);
    useEffect(() => {
        let unsubscribe: (() => void) | undefined;
        void hydrateModelConfig().then(() => {
            useConfigStore.getState().replaceConfig({ ...defaultConfig, channels: new URLSearchParams(location.search).has("channels") ? [createModelChannel({ id: "fixture" })] : [] });
            // Match the workspace bootstrap subscription, including its empty-channel guard.
            unsubscribe = useConfigStore.subscribe((state) => { if (state.config.channels.length) void commitModelConfig(state.config); });
            setReady(true);
        });
        return () => unsubscribe?.();
    }, []);
    return ready ? <Preferences /> : null;
}

function Harness() {
    const [saved, setSaved] = useState<ModelChannel>();
    const dark = new URLSearchParams(location.search).get("theme") === "dark";
    const inherited = new URLSearchParams(location.search).has("inherited");
    const configured = new URLSearchParams(location.search).has("configured");
    const [attempts, setAttempts] = useState(0);
    if (new URLSearchParams(location.search).has("preferences")) return <ConfigProvider theme={getAntThemeConfig(dark)}><App><PreferencesHarness /></App></ConfigProvider>;
    return <ConfigProvider theme={getAntThemeConfig(dark)}><App>
        <ModelServiceEditor initial={createModelChannel({ name: "外接服务", baseUrl: "https://video.example.com/v1", apiKey: "fixture-key", models: inherited || configured ? ["seedance-2.5"] : [], ...(configured ? { modelProfiles: [{ model: "seedance-2.5", capability: "video", protocol: "video-generations-json", videoPricing: { currency: "CNY", mode: "seconds", rates: { "720p": { output: 42, reference_video: 21 } } } }, { model: "disabled-manual", capability: "text", protocol: "chat-completion" }] } : inherited ? { interfaceType: "video-generations-json", modelProfiles: ensureModelProfilesWithUiDefaults(["seedance-2.5"], undefined) } : {}) })} onClose={() => {}} onSave={async (channel) => {
            setAttempts((value) => value + 1);
            if (new URLSearchParams(location.search).has("failSave") && attempts === 0) throw new Error("模拟保存失败，请重试");
            setSaved(channel);
        }} />
        <output data-testid="saved-profile">{saved?.modelProfiles?.[0]?.protocol || "unsaved"}</output>
        <output data-testid="saved-config">{saved ? JSON.stringify(saved) : "unsaved"}</output>
    </App></ConfigProvider>;
}
createRoot(document.getElementById("root")!).render(<Harness />);
