import { memo, useLayoutEffect, useRef, type MouseEvent, type RefObject } from "react";

import { CanvasConnectionLayer } from "@/components/canvas/canvas-connection-layer";
import { ConnectionPath, canvasConnectionPath } from "@/components/canvas/canvas-connections";
import { subscribeCanvasNodeDragPreview } from "@/lib/canvas/canvas-live-viewport";
import type { CanvasDisplayConnection, ViewportTransform } from "@/types/canvas";

type CanvasProjectConnectionsProps = {
    containerRef: RefObject<HTMLDivElement | null>;
    viewport: ViewportTransform;
    displayConnections: CanvasDisplayConnection[];
    selectedConnectionId: string | null;
    relatedConnectionIds: Set<string>;
    scriptScrollTopById: Record<string, number>;
    onConnectionSelect: (connectionId: string) => void;
    onConnectionContextMenu: (event: MouseEvent<SVGPathElement>, connectionId: string) => void;
};

export const CanvasProjectConnections = memo(function CanvasProjectConnections(props: CanvasProjectConnectionsProps) {
    const layerRef = useRef<SVGSVGElement>(null);
    useLayoutEffect(() => {
        const layer = layerRef.current;
        const container = props.containerRef.current;
        if (!container || !layer) return;
        const groups = new Map<string, SVGGElement>();
        layer.querySelectorAll<SVGGElement>("g[data-canvas-connection-id]").forEach((group) => {
            const id = group.dataset.canvasConnectionId;
            if (id) groups.set(id, group);
        });
        return subscribeCanvasNodeDragPreview(container, (preview) => {
            for (const { connection, from, to } of props.displayConnections) {
                if (preview && !preview.nodeIds.has(from.id) && !preview.nodeIds.has(to.id)) continue;
                const group = groups.get(connection.id);
                if (!group) continue;
                const movedFrom = preview?.nodeIds.has(from.id) ? { ...from, position: { x: from.position.x + preview.x, y: from.position.y + preview.y } } : from;
                const movedTo = preview?.nodeIds.has(to.id) ? { ...to, position: { x: to.position.x + preview.x, y: to.position.y + preview.y } } : to;
                const { pathD, startX, startY, endX, endY } = canvasConnectionPath(connection, movedFrom, movedTo, props.scriptScrollTopById[from.id] || 0, props.scriptScrollTopById[to.id] || 0);
                group.querySelectorAll<SVGPathElement>("path[d]").forEach((path) => path.setAttribute("d", pathD));
                const endpoints = group.querySelectorAll<SVGCircleElement>("circle");
                endpoints[0]?.setAttribute("cx", String(startX));
                endpoints[0]?.setAttribute("cy", String(startY));
                endpoints[1]?.setAttribute("cx", String(endX));
                endpoints[1]?.setAttribute("cy", String(endY));
                const gradient = group.querySelector<SVGLinearGradientElement>("linearGradient[gradientUnits]");
                gradient?.setAttribute("x1", String(startX));
                gradient?.setAttribute("y1", String(startY));
                gradient?.setAttribute("x2", String(endX));
                gradient?.setAttribute("y2", String(endY));
            }
        });
    }, [props.containerRef, props.displayConnections, props.scriptScrollTopById]);

    return (
        <CanvasConnectionLayer containerRef={props.containerRef} viewport={props.viewport} layerRef={layerRef}>
            {props.displayConnections.map(({ connection, from, to }) => (
                <ConnectionPath
                    key={connection.id}
                    connection={connection}
                    from={from}
                    to={to}
                    fromScrollTop={props.scriptScrollTopById[from.id] || 0}
                    toScrollTop={props.scriptScrollTopById[to.id] || 0}
                    active={props.selectedConnectionId === connection.id || props.relatedConnectionIds.has(connection.id)}
                    visualMode="full"
                    onSelect={() => props.onConnectionSelect(connection.id)}
                    onContextMenu={(event) => props.onConnectionContextMenu(event, connection.id)}
                />
            ))}
        </CanvasConnectionLayer>
    );
});
