import type { CanvasFolderTheme } from "@/types/canvas";

export const CANVAS_FOLDER_THEME_OPTIONS: ReadonlyArray<{
    key: CanvasFolderTheme;
    label: string;
    cover: string;
}> = [
    { key: "aurora", label: "潮线", cover: "/images/canvas/folder-default-cover.png" },
    { key: "pearl", label: "雾航", cover: "/images/canvas/folder-theme-pearl.png" },
    { key: "ember", label: "赤门", cover: "/images/canvas/folder-theme-ember.png" },
    { key: "obsidian", label: "夜轨", cover: "/images/canvas/folder-theme-obsidian.png" },
];

export function resolveCanvasFolderTheme(value?: string): CanvasFolderTheme {
    return CANVAS_FOLDER_THEME_OPTIONS.some((theme) => theme.key === value) ? (value as CanvasFolderTheme) : "aurora";
}

export function resolveCanvasFolderThemeCover(theme?: string, customCover?: string) {
    const custom = customCover?.trim();
    if (custom) return custom;
    const resolved = resolveCanvasFolderTheme(theme);
    return CANVAS_FOLDER_THEME_OPTIONS.find((item) => item.key === resolved)!.cover;
}
