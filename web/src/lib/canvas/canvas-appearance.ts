import { scopedLocalStorage } from "@/lib/user-scope";
import { STORAGE_KEYS } from "@/constants/storage-keys";
import { canvasAppearanceBaseTheme, normalizeCanvasAppearance, type CanvasAppearanceDefault } from "./canvas-appearance-values";
export * from "./canvas-appearance-values";

export function readCanvasAppearanceDefault(): CanvasAppearanceDefault | null {
    const value = scopedLocalStorage.getItem(STORAGE_KEYS.canvasAppearanceDefault);
    if (!value) return null;
    try {
        const parsed = JSON.parse(value) as Partial<CanvasAppearanceDefault>;
        if (parsed.backgroundMode !== "dots" && parsed.backgroundMode !== "lines" && parsed.backgroundMode !== "blank") return null;
        const fallback = canvasAppearanceBaseTheme(parsed.appearance, "dark");
        return {
            appearance: normalizeCanvasAppearance(parsed.appearance, fallback),
            backgroundMode: parsed.backgroundMode,
        };
    } catch {
        return null;
    }
}

export function writeCanvasAppearanceDefault(value: CanvasAppearanceDefault) {
    const fallback = canvasAppearanceBaseTheme(value.appearance, "dark");
    scopedLocalStorage.setItem(STORAGE_KEYS.canvasAppearanceDefault, JSON.stringify({
        appearance: normalizeCanvasAppearance(value.appearance, fallback),
        backgroundMode: value.backgroundMode,
    }));
}
