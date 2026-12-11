import { isFrameNode } from "@/lib/canvas/canvas-frame";
import { canvasNodeMatchesQuery } from "@/lib/canvas/canvas-node-search";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

/** 节点面板的大纲：分组（背板、文件夹）在前，未分组的节点在最后；组内按画布上的阅读顺序排列。 */
export type CanvasOutlineKind = "image" | "video" | "audio" | "text" | "other";
export type CanvasOutlineFilter = CanvasOutlineKind | "all";

export type CanvasOutlineGroup = {
    id: string;
    frame?: CanvasNodeData;
    title: string;
    nodes: CanvasNodeData[];
};

export type CanvasNodeOutline = {
    groups: CanvasOutlineGroup[];
    /** 按搜索词过滤后、类型筛选前的各类数量。 */
    counts: Record<CanvasOutlineFilter, number>;
    /** 不带任何筛选时的各类数量，用来决定显示哪些类型筛选。 */
    available: Record<CanvasOutlineFilter, number>;
    /** 筛选后列出的节点数，不含分组本身。 */
    total: number;
};

export const UNGROUPED_OUTLINE_ID = "__ungrouped__";

export function canvasOutlineKind(node: CanvasNodeData): CanvasOutlineKind {
    switch (node.type) {
        case CanvasNodeType.Image:
        case CanvasNodeType.Panorama:
            return "image";
        case CanvasNodeType.Video:
            return "video";
        case CanvasNodeType.Audio:
            return "audio";
        case CanvasNodeType.Text:
        case CanvasNodeType.Script:
        case CanvasNodeType.Markdown:
            return "text";
        default:
            return "other";
    }
}

export function buildCanvasNodeOutline(nodes: CanvasNodeData[], options: { query?: string; kind?: CanvasOutlineFilter } = {}): CanvasNodeOutline {
    const query = options.query?.trim() || "";
    const kind = options.kind || "all";
    const nodeIds = new Set(nodes.map((node) => node.id));
    const frames = nodes.filter(isFrameNode).sort(readingOrder);
    const frameIds = new Set(frames.map((frame) => frame.id));
    // 同一批次的子图由批次根节点代表，展开后再定位到具体某张。
    const listed = nodes.filter((node) => !isFrameNode(node) && !(node.metadata?.batchRootId && nodeIds.has(node.metadata.batchRootId)));
    const queried = query ? listed.filter((node) => canvasNodeMatchesQuery(node, query)) : listed;

    const available = countKinds(listed);
    const counts = query ? countKinds(queried) : available;

    const visible = kind === "all" ? queried : queried.filter((node) => canvasOutlineKind(node) === kind);
    const byGroup = new Map<string, CanvasNodeData[]>();
    for (const node of visible) {
        const groupId = node.parentId && frameIds.has(node.parentId) ? node.parentId : UNGROUPED_OUTLINE_ID;
        const group = byGroup.get(groupId);
        if (group) group.push(node);
        else byGroup.set(groupId, [node]);
    }

    const filtering = Boolean(query) || kind !== "all";
    const groups: CanvasOutlineGroup[] = [];
    for (const frame of frames) {
        const children = (byGroup.get(frame.id) || []).sort(readingOrder);
        // 没有筛选时保留空分组，方便从大纲里找到它；筛选时只留有结果或名称匹配的分组。
        if (filtering && !children.length && !(query && canvasNodeMatchesQuery(frame, query))) continue;
        groups.push({ id: frame.id, frame, title: frame.title?.trim() || (frame.metadata?.folder ? "文件夹" : "分组"), nodes: children });
    }
    const ungrouped = (byGroup.get(UNGROUPED_OUTLINE_ID) || []).sort(readingOrder);
    if (ungrouped.length) groups.push({ id: UNGROUPED_OUTLINE_ID, title: frames.length ? "未分组" : "全部节点", nodes: ungrouped });

    return { groups, counts, available, total: visible.length };
}

function countKinds(nodes: CanvasNodeData[]) {
    const counts: Record<CanvasOutlineFilter, number> = { all: nodes.length, image: 0, video: 0, audio: 0, text: 0, other: 0 };
    for (const node of nodes) counts[canvasOutlineKind(node)] += 1;
    return counts;
}

/** 先上后下、同一行从左到右；纵向相差不到半个节点高度视为同一行。 */
function readingOrder(left: CanvasNodeData, right: CanvasNodeData) {
    const rowTolerance = Math.min(left.height, right.height) / 2;
    if (Math.abs(left.position.y - right.position.y) > rowTolerance) return left.position.y - right.position.y;
    return left.position.x - right.position.x;
}
