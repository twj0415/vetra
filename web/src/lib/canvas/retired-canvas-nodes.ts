import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

export function withoutRetiredDirectorNodes(nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const removedIds = new Set(nodes.filter((node) => {
        const metadata = node.metadata as (CanvasNodeData["metadata"] & { directorSceneId?: string }) | undefined;
        // Early canvases stored Director cards as video nodes.
        return String(node.type) === "director"
            || (node.type === CanvasNodeType.Video && Boolean(metadata?.directorSceneId) && !metadata?.content && !metadata?.storageKey);
    }).map((node) => node.id));
    if (!removedIds.size) return { nodes, connections };
    return {
        nodes: nodes.filter((node) => !removedIds.has(node.id)).map((node) =>
            node.parentId && removedIds.has(node.parentId) ? { ...node, parentId: undefined } : node),
        connections: connections.filter((edge) => !removedIds.has(edge.fromNodeId) && !removedIds.has(edge.toNodeId)),
    };
}
