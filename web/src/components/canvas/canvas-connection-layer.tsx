import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";

import { subscribeCanvasGraphicsViewportPreview } from "@/lib/canvas/canvas-live-viewport";
import type { ViewportTransform } from "@/types/canvas";

/** 放在 InfiniteCanvas 的 graphicsLayer 中；只变换 SVG 坐标，让 non-scaling-stroke 固定屏幕线宽。 */
export function CanvasConnectionLayer({ containerRef, viewport, layerRef, children }: {
    containerRef: RefObject<HTMLDivElement | null>;
    viewport: ViewportTransform;
    layerRef?: RefObject<SVGSVGElement | null>;
    children: ReactNode;
}) {
    const worldRef = useRef<SVGGElement>(null);
    useLayoutEffect(() => {
        const world = worldRef.current;
        const container = containerRef.current;
        if (!world || !container) return;
        const sync = (next: ViewportTransform) => {
            world.setAttribute("transform", `translate(${next.x} ${next.y}) scale(${next.k})`);
        };
        sync(viewport);
        return subscribeCanvasGraphicsViewportPreview(container, sync);
    }, [containerRef, viewport]);

    return (
        <svg ref={layerRef} data-canvas-connection-layer className="absolute inset-0" width="100%" height="100%" style={{ pointerEvents: "none", zIndex: 0 }}>
            <g ref={worldRef} transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.k})`}>
                {children}
            </g>
        </svg>
    );
}
