import { create } from "zustand";
import { persist } from "zustand/middleware";
import { STORAGE_KEYS } from "@/constants/storage-keys";

export type ThemeName = "light" | "dark";

export function normalizeTheme(value: unknown): ThemeName {
    return value === "light" ? "light" : "dark";
}

type ThemeStore = {
    theme: ThemeName;
    setTheme: (theme?: string) => void;
};

export const useThemeStore = create<ThemeStore>()(
    persist(
        (set) => ({
            theme: "dark",
            setTheme: (theme) => set({ theme: normalizeTheme(theme) }),
        }),
        {
            name: STORAGE_KEYS.themeStore,
            // 持久化恢复校验：旧版本/坏 session 写入的非法值回退到 dark，
            // 避免 canvasThemes[非法值] = undefined 触发 "reading 'node'" 崩溃
            merge: (persisted, current) => ({ ...current, theme: normalizeTheme((persisted as Partial<ThemeStore> | null)?.theme) }),
        },
    ),
);
