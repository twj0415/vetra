import type { RefObject } from "react";

import { activeConnectionPath, CanvasConnectionBeam } from "./canvas-connections";
import { CanvasConnectionLayer } from "./canvas-connection-layer";
import { CANVAS_CONNECTION_STROKE_WIDTH, type CanvasTheme } from "@/lib/canvas-theme";
import type { CanvasBatchConnectionPreview } from "@/lib/canvas/canvas-batch-connection";
import type { CanvasNodeData, ConnectionHandle, Position, ViewportTransform } from "@/types/canvas";

type CanvasConnectionDraftsProps = {
    containerRef: RefObject<HTMLDivElement | null>;
    viewport: ViewportTransform;
    theme: CanvasTheme;
    connectingParams: ConnectionHandle | null;
    batchConnectionPreview: CanvasBatchConnectionPreview | null;
    mouseWorld: Position;
    connectionTargetNodeId: string | null;
    connectionTargetHandleId?: string;
    nodeById: Map<string, CanvasNodeData>;
    scriptScrollTopById: Record<string, number>;
};

/**
 * 拖线草稿：底线加与连线同款的水滴流光。放在节点世界层之上的独立 SVG 层，
 * 整条草稿都盖在卡片上方；交互期复用实时视口变换，不等 React 提交。
 */
export function CanvasConnectionDrafts(props: CanvasConnectionDraftsProps) {
    const batch = props.batchConnectionPreview;
    const handles: ConnectionHandle[] = batch ? batch.sourceNodeIds.map((nodeId) => ({ nodeId, handleType: "source" })) : props.connectingParams ? [props.connectingParams] : [];
    const active = handles.length > 0;

    if (!active) return null;
    const targetId = batch ? batch.targetNodeId : props.connectionTargetNodeId;
    const targetNode = targetId ? props.nodeById.get(targetId) : undefined;
    const target = targetNode ? {
        node: targetNode,
        handleId: batch ? batch.targetHandleId : props.connectionTargetHandleId,
        scrollTop: props.scriptScrollTopById[targetNode.id],
    } : undefined;
    // 批量连线：全部不可连时用危险色，部分可连时用强调色，提示松手结果。
    const stroke = batch?.status === "invalid" ? props.theme.accent.danger : batch?.status === "partial" ? props.theme.node.activeStroke : props.theme.connection.stroke;
    const pointer = batch?.mouseWorld || props.mouseWorld;
    return (
        <div data-canvas-connection-drafts aria-hidden className="pointer-events-none absolute inset-0 z-[var(--z-canvas-overlay)] overflow-hidden">
            <CanvasConnectionLayer containerRef={props.containerRef} viewport={props.viewport}>
                {handles.map((handle) => {
                    const pathD = activeConnectionPath(props.nodeById.get(handle.nodeId), handle, pointer, props.scriptScrollTopById[handle.nodeId], target);
                    return pathD ? (
                        <g key={handle.nodeId}>
                            <path d={pathD} fill="none" stroke={stroke} strokeWidth={CANVAS_CONNECTION_STROKE_WIDTH} strokeOpacity={0.72} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                            <CanvasConnectionBeam pathD={pathD} color={props.theme.connection.beam} />
                        </g>
                    ) : null;
                })}
            </CanvasConnectionLayer>
        </div>
    );
}
