import { App, Button } from "antd";
import { useEffect, useRef, useState } from "react";
import { commitModelConfig, flushModelConfig, getModelConfigPersistenceState } from "@/services/model-config-repository";
import { useConfigStore } from "@/stores/use-config-store";
import { getErrorMessage } from "@/lib/errors";

type Card = "models" | "assistant";
export type SettingsSaveState = { status: "saving" | "saved" | "error"; error?: string };

export function SettingsSaveStatus({ state, onRetry, savedLabel = "已保存" }: { state?: SettingsSaveState; onRetry: () => void; savedLabel?: string }) {
    if (!state) return <span className="settings-save-status">自动保存</span>;
    return <span className="settings-save-status" role={state.status === "error" ? "alert" : "status"}>
        {state.status === "error" ? <>未保存<Button size="small" type="link" onClick={onRetry}>重试</Button><span>{state.error}</span></> : state.status === "saving" ? "正在保存…" : savedLabel}
    </span>;
}

export function useSettingsAutosave() {
    const { message } = App.useApp();
    const [states, setStates] = useState<Partial<Record<Card, SettingsSaveState>>>({});
    const pending = useRef(new Map<Card, Set<string>>());
    const version = useRef(0);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; clearTimeout(timer.current); };
    }, []);

    const persist = async () => {
        const current = ++version.current;
        clearTimeout(timer.current);
        const cards = [...pending.current.keys()];
        setStates((previous) => ({ ...previous, ...Object.fromEntries(cards.map((card) => [card, { status: "saving" }])) }));
        try {
            // The workspace subscriber normally commits synchronously. With no
            // channels it does not, so explicitly persist these settings too.
            const config = useConfigStore.getState().config;
            if (config.channels.length) await flushModelConfig();
            else await commitModelConfig(config);
            const saved = getModelConfigPersistenceState();
            if (saved.status !== "saved" || saved.dirty) throw new Error(saved.error || "工作区尚未确认保存，请重试");
            if (!mounted.current || current !== version.current) return;
            setStates((previous) => ({ ...previous, ...Object.fromEntries(cards.map((card) => [card, { status: "saved" }])) }));
            timer.current = setTimeout(() => {
                const labels = [...pending.current.values()].flatMap((items) => [...items]);
                const nextRound = pending.current.has("assistant");
                pending.current.clear();
                void message.success({ key: "settings-autosave", content: `${labels.join("、")}已保存${nextRound ? "，助手设置从下一轮对话生效" : ""}` });
            }, 450);
        } catch (error) {
            if (!mounted.current || current !== version.current) return;
            const detail = getErrorMessage(error, "保存失败，请重试");
            setStates((previous) => ({ ...previous, ...Object.fromEntries(cards.map((card) => [card, { status: "error", error: detail }])) }));
            void message.error({ key: "settings-autosave", content: "设置未保存，请在卡片中重试" });
        }
    };

    return {
        states,
        retry: () => void persist(),
        change: (card: Card, label: string, update: () => void) => {
            const labels = pending.current.get(card) || new Set<string>();
            labels.add(label);
            pending.current.set(card, labels);
            update();
            void persist();
        },
    };
}
