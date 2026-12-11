import type { CanvasDisplayConnection } from "@/types/canvas";

/**
 * 隐藏连线时只保留当前交互焦点（悬停、选中、激活节点和选中连线）的直接连线。
 * 返回结果同时供 Leafer 视觉层和 SVG 命中层使用，避免出现“看不见但仍能点到”的连线。
 */
export function filterCanvasDisplayConnections(
    connections: CanvasDisplayConnection[],
    options: {
        hidden: boolean;
        hoveredNodeId?: string | null;
        selectedNodeIds?: ReadonlySet<string>;
        activeNodeId?: string | null;
        selectedConnectionId?: string | null;
    },
) {
    if (!options.hidden) return connections;

    const focusedNodeIds = new Set<string>();
    if (options.hoveredNodeId) focusedNodeIds.add(options.hoveredNodeId);
    if (options.activeNodeId) focusedNodeIds.add(options.activeNodeId);
    options.selectedNodeIds?.forEach((nodeId) => focusedNodeIds.add(nodeId));
    if (!focusedNodeIds.size && !options.selectedConnectionId) return [];

    return connections.filter(
        ({ connection, from, to }) =>
            connection.id === options.selectedConnectionId ||
            focusedNodeIds.has(connection.fromNodeId) ||
            focusedNodeIds.has(connection.toNodeId) ||
            focusedNodeIds.has(from.id) ||
            focusedNodeIds.has(to.id),
    );
}
