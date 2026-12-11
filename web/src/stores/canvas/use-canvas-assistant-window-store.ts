import { create } from "zustand";
import { getActiveUserScope, scopedLocalStorage, subscribeUserScope } from "@/lib/user-scope";
import type { AssistantWindowRect } from "@/lib/canvas/canvas-assistant-window";
import { STORAGE_KEYS } from "@/constants/storage-keys";

export type AssistantLauncherPosition = Pick<AssistantWindowRect, "x" | "y">;

type WindowPreference = {
    mode: "floating" | "docked";
    rect: AssistantWindowRect | null;
    launcherPosition: AssistantLauncherPosition | null;
};

function readPreference(): WindowPreference {
    try {
        const saved = JSON.parse(scopedLocalStorage.getItem(STORAGE_KEYS.assistantWindow) || "null");
        const rect = saved?.rect;
        const launcherPosition = saved?.launcherPosition;
        return {
            // 宽屏默认停靠右侧：画布让出这块宽度，底栏和空态不会被挡住；用户主动切到浮窗后才记住浮窗。
            mode: saved?.mode === "floating" ? "floating" : "docked",
            rect: rect && [rect.x, rect.y, rect.width, rect.height].every(value => typeof value === "number" && Number.isFinite(value))
                ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
            launcherPosition: Number.isFinite(launcherPosition?.x) && Number.isFinite(launcherPosition?.y)
                ? { x: launcherPosition.x, y: launcherPosition.y } : null,
        };
    } catch { return { mode: "docked", rect: null, launcherPosition: null }; }
}

export const useCanvasAssistantWindowStore = create<WindowPreference & {
    scope: string;
    setMode: (mode: WindowPreference["mode"]) => void;
    setRect: (rect: AssistantWindowRect | null) => void;
    setLauncherPosition: (position: AssistantLauncherPosition) => void;
}>((set, get) => {
    const save = () => {
        const { scope, mode, rect, launcherPosition } = get();
        if (scope === getActiveUserScope()) scopedLocalStorage.setItem(STORAGE_KEYS.assistantWindow, JSON.stringify({ mode, rect, launcherPosition }));
    };
    return {
        ...readPreference(), scope: getActiveUserScope(),
        setMode: mode => { set({ mode }); save(); },
        setRect: rect => { set({ rect }); save(); },
        setLauncherPosition: launcherPosition => { set({ launcherPosition }); save(); },
    };
});

subscribeUserScope(() => useCanvasAssistantWindowStore.setState({ ...readPreference(), scope: getActiveUserScope() }));
