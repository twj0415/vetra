import { CanvasTopBarSurface, type CanvasTopBarSurfaceProps } from "@/components/canvas/canvas-top-bar-surface";
import { useCanvasThemeStore } from "@/stores/canvas/use-canvas-theme-store";

export function CanvasTopBar(props: Omit<CanvasTopBarSurfaceProps, "colorTheme">) {
    const colorTheme = useCanvasThemeStore((state) => state.theme);
    return <CanvasTopBarSurface {...props} colorTheme={colorTheme} />;
}
