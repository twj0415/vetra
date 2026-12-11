import { InfiniteCanvasSurface, type InfiniteCanvasSurfaceProps } from "./infinite-canvas-surface";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";

export function InfiniteCanvas(props: Omit<InfiniteCanvasSurfaceProps, "colorTheme">) {
    const colorTheme = useActiveTheme();
    return <InfiniteCanvasSurface {...props} colorTheme={colorTheme} />;
}
