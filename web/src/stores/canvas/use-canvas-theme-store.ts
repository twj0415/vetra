import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ThemeName } from "@/stores/use-theme-store";
import { normalizeTheme, useThemeStore } from "@/stores/use-theme-store";
import { useLayoutEffect } from "react";
import { STORAGE_KEYS } from "@/constants/storage-keys";

/** surface 是编辑器当前画布底色（含自定义外观），供桌面自定义标题栏取色；不持久化。 */
type CanvasThemeStore = { theme: ThemeName; active: boolean; surface: string | null; setTheme: (theme?: string) => void };

/** 画布外观是编辑器状态，不能写入用户工作台的全局主题。 */
export const useCanvasThemeStore = create<CanvasThemeStore>()(
    persist(
        (set) => ({ theme: "dark", active: false, surface: null, setTheme: (theme) => set({ theme: normalizeTheme(theme) }) }),
        {
            // v2 intentionally drops the legacy key: older builds could persist
            // an incidental light fallback and later revive it while opening a canvas.
            name: STORAGE_KEYS.canvasTheme,
            partialize: ({ theme }) => ({ theme }),
            merge: (persisted, current) => ({ ...current, theme: normalizeTheme((persisted as Partial<CanvasThemeStore> | null)?.theme) }),
        },
    ),
);

/** 编辑器卸载后自动恢复工作台的主题偏好；包括 body 上的 AntD 浮层。 */
export function useCanvasThemeScope() {
    useLayoutEffect(() => {
        useCanvasThemeStore.setState({ active: true });
        return () => { useCanvasThemeStore.setState({ active: false, surface: null }); };
    }, []);
}

/** 编辑器把实际渲染的画布底色同步给窗口外壳；只在 useCanvasThemeScope 生效期间读取。 */
export function useCanvasSurface(surface: string) {
    useLayoutEffect(() => {
        useCanvasThemeStore.setState({ surface });
    }, [surface]);
}

export function useActiveTheme() {
    const workspaceTheme = useThemeStore((state) => state.theme);
    const canvasTheme = useCanvasThemeStore((state) => state.theme);
    const active = useCanvasThemeStore((state) => state.active);
    return active ? canvasTheme : workspaceTheme;
}
