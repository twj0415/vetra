import React, { useState } from "react";
import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";

import { CANVAS_CONNECTION_STROKE_WIDTH, canvasThemes } from "@/lib/canvas-theme";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { canvasConnectionAnchor, canvasConnectionCurve } from "@/lib/canvas/canvas-connection-geometry";
import type { CanvasConnection, CanvasNodeData, ConnectionHandle, Position } from "@/types/canvas";

export const ConnectionPath = React.memo(function ConnectionPath({
    connection,
    from,
    to,
    fromScrollTop = 0,
    toScrollTop = 0,
    active,
    visualMode = "full",
    hideVisual = false,
    onSelect,
    onContextMenu,
}: {
    connection: CanvasConnection;
    from: CanvasNodeData;
    to: CanvasNodeData;
    fromScrollTop?: number;
    toScrollTop?: number;
    active: boolean;
    visualMode?: "full" | "hover-only";
    hideVisual?: boolean;
    onSelect: () => void;
    onContextMenu?: (event: ReactMouseEvent<SVGPathElement>) => void;
}) {
    const theme = canvasThemes[useActiveTheme()];
    const [hovered, setHovered] = useState(false);
    const { pathD, startX, startY, endX, endY } = canvasConnectionPath(connection, from, to, fromScrollTop, toScrollTop);
    const emphasized = active || hovered;
    const stroke = active ? theme.connection.selectedStroke : hovered ? theme.connection.hoverStroke : theme.connection.stroke;
    const beam = active ? theme.connection.beam : theme.connection.hoverBeam;
    const endpointFill = emphasized ? beam : stroke;
    const showVisual = shouldShowConnectionVisual({ visualMode, hovered, hideVisual });
    const showEmphasis = !hideVisual && emphasized;

    return (
        <g data-canvas-connection-id={connection.id}>
            <path
                data-connection-id={connection.id}
                data-connection-active={active ? "true" : "false"}
                d={pathD}
                stroke="transparent"
                strokeWidth="16"
                vectorEffect="non-scaling-stroke"
                fill="none"
                style={{ cursor: "pointer", pointerEvents: "stroke" }}
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                onClick={(event) => {
                    event.stopPropagation();
                    onSelect();
                }}
                onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onContextMenu?.(event);
                }}
            />
            {showVisual ? <path
                d={pathD}
                stroke={stroke}
                strokeWidth={CANVAS_CONNECTION_STROKE_WIDTH}
                vectorEffect="non-scaling-stroke"
                strokeOpacity={0.8}
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ pointerEvents: "none" }}
            /> : null}
            {showVisual ? <>
                <circle cx={startX} cy={startY} r={2.5} fill={endpointFill} fillOpacity={0.8} vectorEffect="non-scaling-stroke" style={{ pointerEvents: "none" }} />
                <circle cx={endX} cy={endY} r={2.5} fill={endpointFill} fillOpacity={0.8} vectorEffect="non-scaling-stroke" style={{ pointerEvents: "none" }} />
            </> : null}
            {showEmphasis ? <CanvasConnectionBeam pathD={pathD} color={beam} /> : null}
        </g>
    );
}, (previous, next) => previous.connection === next.connection && previous.from === next.from && previous.to === next.to && previous.active === next.active && previous.visualMode === next.visualMode && previous.hideVisual === next.hideVisual && previous.fromScrollTop === next.fromScrollTop && previous.toScrollTop === next.toScrollTop);

// 8 层前缘对齐的短线：越靠近头部越宽、越深，叠出圆头细尾的水滴轮廓。
const BEAM_LAYERS = [0.35, 0.6, 0.9, 1.2, CANVAS_CONNECTION_STROKE_WIDTH, 1.65, 1.9, 2.1].map((width, index) => ({
    length: 36 - index * 4,
    offset: -index * 4,
    width,
    opacity: 0.14 + index * 0.07,
}));

/**
 * 沿连线前进的水滴流光。各层都沿原曲线行进，转弯时尾部自然贴线；
 * pathLength 归一化为 300，周期是路径的三分之一，长短线速度一致、循环无跳帧。
 * 动画完全由 CSS 驱动，不逐帧更新 React；SVG 坐标变换不改变屏幕上的线宽。
 */
export function CanvasConnectionBeam({ pathD, color }: { pathD: string; color: string }) {
    return <g data-connection-beam aria-hidden="true" style={{ pointerEvents: "none" }}>
        {BEAM_LAYERS.map(({ length, offset, width, opacity }) => <path
            key={length}
            className="canvas-connection-comet"
            d={pathD}
            pathLength={300}
            stroke={color}
            strokeWidth={width}
            vectorEffect="non-scaling-stroke"
            strokeOpacity={opacity}
            strokeDasharray={`${length} ${100 - length}`}
            strokeDashoffset={offset}
            strokeLinecap="round"
            fill="none"
            style={{ "--canvas-beam-offset": `${offset}px` } as CSSProperties}
        />)}
    </g>;
}

export function canvasConnectionPath(connection: CanvasConnection, from: CanvasNodeData, to: CanvasNodeData, fromScrollTop = 0, toScrollTop = 0) {
    const start = canvasConnectionAnchor(from, "source", connection.fromHandleId, fromScrollTop);
    const end = canvasConnectionAnchor(to, "target", connection.toHandleId, toScrollTop);
    return { pathD: connection.pathD || canvasConnectionCurve(start, end), startX: start.x, startY: start.y, endX: end.x, endY: end.y };
}

export function shouldShowConnectionVisual({ visualMode, hovered, hideVisual }: { visualMode: "full" | "hover-only"; hovered: boolean; hideVisual: boolean }) {
    return !hideVisual && (visualMode === "full" || hovered);
}

export function activeConnectionPath(
    node: CanvasNodeData | undefined,
    handle: ConnectionHandle,
    mouseWorld: Position,
    nodeScrollTop = 0,
    target?: { node: CanvasNodeData; handleId?: string; scrollTop?: number },
) {
    if (!node) return "";
    const fromSource = handle.handleType === "source";
    const origin = canvasConnectionAnchor(node, handle.handleType, handle.handleId, nodeScrollTop);
    const destination = target ? canvasConnectionAnchor(target.node, fromSource ? "target" : "source", target.handleId, target.scrollTop) : mouseWorld;
    return fromSource ? canvasConnectionCurve(origin, destination) : canvasConnectionCurve(destination, origin);
}
