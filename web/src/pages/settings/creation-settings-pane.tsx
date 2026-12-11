import { App, Switch } from "antd";
import { useEffect, useRef, useState } from "react";
import { useCreationPreferencesStore } from "@/stores/use-creation-preferences-store";
import { scopedLocalStorage } from "@/lib/user-scope";
import { STORAGE_KEYS } from "@/constants/storage-keys";
import { SettingsHelp } from "./settings-help";
import { SettingsSaveStatus, type SettingsSaveState } from "./use-settings-autosave";

type PreferenceKey = "showInspiration" | "showContextUsage" | "showModelCallHealth";

export function CreationSettingsPane() {
    const { message } = App.useApp();
    const [saveState, setSaveState] = useState<SettingsSaveState>();
    const pending = useRef(new Map<PreferenceKey, boolean>());
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(timer.current), []);
    const showInspiration = useCreationPreferencesStore((state) => state.preferences.showInspiration !== false);
    const rememberShowInspiration = useCreationPreferencesStore((state) => state.rememberShowInspiration);
    const showContextUsage = useCreationPreferencesStore((state) => state.preferences.showContextUsage !== false);
    const rememberShowContextUsage = useCreationPreferencesStore((state) => state.rememberShowContextUsage);
    const showModelCallHealth = useCreationPreferencesStore((state) => state.preferences.showModelCallHealth !== false);
    const rememberShowModelCallHealth = useCreationPreferencesStore((state) => state.rememberShowModelCallHealth);
    const confirmSaved = () => {
        clearTimeout(timer.current);
        try {
            const stored = JSON.parse(scopedLocalStorage.getItem(STORAGE_KEYS.creationPreferences) || "null");
            if (![...pending.current].every(([key, value]) => stored?.state?.preferences?.[key] === value)) throw new Error("未写入");
            setSaveState({ status: "saved" });
            pending.current.clear();
            timer.current = setTimeout(() => { void message.success({ key: "creation-preferences-save", content: "创作页偏好已保存到当前设备，立即生效" }); }, 450);
        } catch {
            setSaveState({ status: "error", error: "当前已应用，但未保存到此设备，重新打开后可能恢复。" });
            void message.error({ key: "creation-preferences-save", content: "创作页偏好未保存，请重试" });
        }
    };
    const change = (key: PreferenceKey, value: boolean, remember: (value: boolean) => void) => {
        pending.current.set(key, value);
        remember(value);
        confirmSaved();
    };
    const retry = () => {
        useCreationPreferencesStore.setState((state) => ({ preferences: { ...state.preferences, ...Object.fromEntries(pending.current) } }));
        confirmSaved();
    };
    return <section className="settings-section settings-card" aria-label="创作页配置">
        <div className="settings-pane-header"><h2>创作页</h2><SettingsSaveStatus state={saveState} onRetry={retry} savedLabel="已保存到当前设备" /></div>
        <div className="model-default-settings">
            <div className="model-default-setting-row">
                <div className="model-default-setting-label"><div>
                    <h3 id="creation-inspiration-label">显示灵感作品 <SettingsHelp label="显示灵感作品">在创作首页展示灵感作品。偏好保存在当前设备，立即生效。</SettingsHelp></h3>
                </div></div>
                <div className="model-default-setting-control"><Switch aria-labelledby="creation-inspiration-label" checked={showInspiration} onChange={(value) => change("showInspiration", value, rememberShowInspiration)} /></div>
            </div>
            <div className="model-default-setting-row">
                <div className="model-default-setting-label"><div>
                    <h3 id="creation-context-usage-label">显示上下文用量 <SettingsHelp label="显示上下文用量">在创作页显示当前上下文使用情况。偏好保存在当前设备，立即生效。</SettingsHelp></h3>
                </div></div>
                <div className="model-default-setting-control"><Switch aria-labelledby="creation-context-usage-label" checked={showContextUsage} onChange={(value) => change("showContextUsage", value, rememberShowContextUsage)} /></div>
            </div>
            <div className="model-default-setting-row">
                <div className="model-default-setting-label"><div>
                    <h3 id="creation-model-health-label">显示模型调用状态 <SettingsHelp label="显示模型调用状态">在模型选择菜单中用圆点显示最近 10 次生成的成败。关闭后不再读取调用记录，立即生效。</SettingsHelp></h3>
                </div></div>
                <div className="model-default-setting-control"><Switch aria-labelledby="creation-model-health-label" checked={showModelCallHealth} onChange={(value) => change("showModelCallHealth", value, rememberShowModelCallHealth)} /></div>
            </div>
        </div>
    </section>;
}
