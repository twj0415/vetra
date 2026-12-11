import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { scopedLocalStorage } from "@/lib/user-scope";
import { STORAGE_KEYS } from "@/constants/storage-keys";

export type CreationModePreference = "text" | "image" | "video";

export type CreationImagePreferences = {
    model?: string;
    ratio?: string;
    quality?: string;
    count?: string;
    transparentBackground?: string;
};

export type CreationVideoPreferences = {
    model?: string;
    ratio?: string;
    seconds?: string;
    videoQuality?: string;
    generateAudio?: string;
    watermark?: string;
};

export type CreationComposerPreferences = {
    showInspiration?: boolean;
    showContextUsage?: boolean;
    /** 模型选择器里是否显示最近调用状态圆点；未设置时默认显示。 */
    showModelCallHealth?: boolean;
    promptFontSize?: number;
    mode?: CreationModePreference;
    image?: CreationImagePreferences;
    video?: CreationVideoPreferences;
};

type CreationPreferencesStore = {
    hydrated: boolean;
    preferences: CreationComposerPreferences;
    rememberMode: (mode: CreationModePreference) => void;
    rememberShowInspiration: (show: boolean) => void;
    rememberShowContextUsage: (show: boolean) => void;
    rememberShowModelCallHealth: (show: boolean) => void;
    rememberPromptFontSize: (fontSize: number) => void;
    rememberImageSettings: (settings: CreationImagePreferences) => void;
    rememberVideoSettings: (settings: CreationVideoPreferences) => void;
};

export const DEFAULT_PROMPT_FONT_SIZE = 14;
export const MIN_PROMPT_FONT_SIZE = 12;
export const MAX_PROMPT_FONT_SIZE = 28;

function normalizePromptFontSize(value: number) {
    return Math.min(MAX_PROMPT_FONT_SIZE, Math.max(MIN_PROMPT_FONT_SIZE, Math.round(value)));
}

function nonEmptyString(value: unknown): value is string {
    return typeof value === "string" && Boolean(value.trim());
}

function normalizeImagePreferences(value: unknown): CreationImagePreferences | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const raw = value as Record<string, unknown>;
    const preferences = {
        ...(nonEmptyString(raw.model) ? { model: raw.model } : {}),
        ...(nonEmptyString(raw.ratio) ? { ratio: raw.ratio } : {}),
        ...(nonEmptyString(raw.quality) ? { quality: raw.quality } : {}),
        ...(nonEmptyString(raw.count) ? { count: raw.count } : {}),
        ...(nonEmptyString(raw.transparentBackground) ? { transparentBackground: raw.transparentBackground } : {}),
    };
    return Object.keys(preferences).length ? preferences : undefined;
}

function normalizeVideoPreferences(value: unknown): CreationVideoPreferences | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const raw = value as Record<string, unknown>;
    const preferences = {
        ...(nonEmptyString(raw.model) ? { model: raw.model } : {}),
        ...(nonEmptyString(raw.ratio) ? { ratio: raw.ratio } : {}),
        ...(nonEmptyString(raw.seconds) ? { seconds: raw.seconds } : {}),
        ...(nonEmptyString(raw.videoQuality) ? { videoQuality: raw.videoQuality } : {}),
        ...(nonEmptyString(raw.generateAudio) ? { generateAudio: raw.generateAudio } : {}),
        ...(nonEmptyString(raw.watermark) ? { watermark: raw.watermark } : {}),
    };
    return Object.keys(preferences).length ? preferences : undefined;
}

export function normalizeCreationComposerPreferences(value: unknown): CreationComposerPreferences {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const raw = value as Record<string, unknown>;
    const image = normalizeImagePreferences(raw.image);
    const video = normalizeVideoPreferences(raw.video);
    return {
        ...(typeof raw.showInspiration === "boolean" ? { showInspiration: raw.showInspiration } : {}),
        ...(typeof raw.showModelCallHealth === "boolean" ? { showModelCallHealth: raw.showModelCallHealth } : {}),
        ...(typeof raw.showContextUsage === "boolean" ? { showContextUsage: raw.showContextUsage } : {}),
        ...(typeof raw.promptFontSize === "number" && Number.isFinite(raw.promptFontSize) ? { promptFontSize: normalizePromptFontSize(raw.promptFontSize) } : {}),
        ...(raw.mode === "text" || raw.mode === "image" || raw.mode === "video" ? { mode: raw.mode } : {}),
        ...(image ? { image } : {}),
        ...(video ? { video } : {}),
    };
}

export const useCreationPreferencesStore = create<CreationPreferencesStore>()(
    persist(
        (set) => ({
            hydrated: false,
            preferences: {},
            rememberShowInspiration: (showInspiration) => set((state) => ({ preferences: { ...state.preferences, showInspiration } })),
            rememberShowContextUsage: (showContextUsage) => set((state) => ({ preferences: { ...state.preferences, showContextUsage } })),
            rememberShowModelCallHealth: (showModelCallHealth) => set((state) => ({ preferences: { ...state.preferences, showModelCallHealth } })),
            rememberMode: (mode) => set((state) => ({ preferences: { ...state.preferences, mode } })),
            rememberPromptFontSize: (fontSize) => {
                if (Number.isFinite(fontSize)) set((state) => ({ preferences: { ...state.preferences, promptFontSize: normalizePromptFontSize(fontSize) } }));
            },
            rememberImageSettings: (settings) => set((state) => ({ preferences: { ...state.preferences, image: { ...state.preferences.image, ...settings } } })),
            rememberVideoSettings: (settings) => set((state) => ({ preferences: { ...state.preferences, video: { ...state.preferences.video, ...settings } } })),
        }),
        {
            name: STORAGE_KEYS.creationPreferences,
            storage: createJSONStorage(() => scopedLocalStorage),
            partialize: (state) => ({ preferences: state.preferences }),
            merge: (persisted, current) => {
                const stored = (persisted || {}) as Partial<CreationPreferencesStore>;
                return { ...current, preferences: normalizeCreationComposerPreferences(stored.preferences) };
            },
            onRehydrateStorage: () => () => {
                // localStorage 同步恢复发生在 create 返回前，延后访问导出的 store。
                queueMicrotask(() => useCreationPreferencesStore.setState({ hydrated: true }));
            },
        },
    ),
);
