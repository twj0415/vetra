import { CanvasZoomControlsSurface, type CanvasZoomControlsSurfaceProps } from "./canvas-zoom-controls-surface";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";

export function CanvasZoomControls(props: Omit<CanvasZoomControlsSurfaceProps, "colorTheme">) {
    const colorTheme = useActiveTheme();
    return <CanvasZoomControlsSurface {...props} colorTheme={colorTheme} />;
}
