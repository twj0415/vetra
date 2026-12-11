import { CanvasNodeType, type CanvasNodeData, type Position } from "@/types/canvas";
import { canvasMediaNodeOrigin, canvasMediaNodeRole } from "@/lib/canvas/canvas-node-semantics";

type Size = {
    width: number;
    height: number;
};

const BATCH_CHILD_OFFSET_X = 120;
const BATCH_CHILD_GAP = 36;
const NODE_CLEARANCE = 36;

export function canGenerateImageInPlace(sourceNode: CanvasNodeData | undefined) {
    return canGenerateMediaInPlace(sourceNode, CanvasNodeType.Image);
}

export function canGenerateMediaInPlace(sourceNode: CanvasNodeData | undefined, mediaType: typeof CanvasNodeType.Image | typeof CanvasNodeType.Video | typeof CanvasNodeType.Audio) {
    if (sourceNode?.type !== mediaType) return false;
    if (sourceNode.metadata?.generationResultPlacement) return sourceNode.metadata.generationResultPlacement === "replace-node";
    if (!sourceNode.metadata?.content) return true;
    if (canvasMediaNodeRole(sourceNode) === "generator") return true;
    if (canvasMediaNodeOrigin(sourceNode) === "generated" && Boolean((sourceNode.metadata?.composerContent || sourceNode.metadata?.prompt)?.trim())) return true;
    // 兼容显式落点字段引入前创建的复制节点和版本节点。
    return Boolean(sourceNode.metadata?.copiedFromNodeId || sourceNode.metadata?.versionOfNodeId);
}

export function canGenerateTextInPlace(sourceNode: CanvasNodeData | undefined) {
    return sourceNode?.type === CanvasNodeType.Text;
}

export function planTextGenerationTargets(input: {
    nodeId: string;
    sourceNode: CanvasNodeData | undefined;
    isConfigNode: boolean;
    count: number;
    createId: () => string;
}) {
    const generateInPlace = !input.isConfigNode && canGenerateTextInPlace(input.sourceNode);
    const childIds = Array.from({ length: generateInPlace ? Math.max(0, input.count - 1) : input.count }, input.createId);
    return {
        generateInPlace,
        childIds,
        targetIds: generateInPlace ? [input.nodeId, ...childIds] : childIds,
    };
}

export function generationFailureNodeStatus(hasPreviousResult: boolean) {
    return hasPreviousResult ? "success" as const : "error" as const;
}

export function imageGenerationGroupSize(rootSize: Size, imageSize: Size, childCount: number): Size {
    if (childCount <= 0) return rootSize;
    const columns = Math.min(childCount, 2);
    const rows = Math.ceil(childCount / 2);
    return {
        width: rootSize.width + BATCH_CHILD_OFFSET_X + columns * imageSize.width + (columns - 1) * BATCH_CHILD_GAP,
        height: Math.max(rootSize.height, rows * imageSize.height + (rows - 1) * BATCH_CHILD_GAP),
    };
}

export function imageGenerationChildPosition(rootPosition: Position, rootWidth: number, imageSize: Size, index: number): Position {
    return {
        x: rootPosition.x + rootWidth + BATCH_CHILD_OFFSET_X + (index % 2) * (imageSize.width + BATCH_CHILD_GAP),
        y: rootPosition.y + Math.floor(index / 2) * (imageSize.height + BATCH_CHILD_GAP),
    };
}

export function findAvailableGenerationGroupPosition(nodes: CanvasNodeData[], preferred: Position, groupSize: Size): Position {
    const down = resolveCollisions(nodes, preferred, groupSize, "down");
    const right = resolveCollisions(nodes, preferred, groupSize, "right");
    const downDistance = down.y - preferred.y;
    const rightDistance = right.x - preferred.x;
    return downDistance <= rightDistance ? down : right;
}

/**
 * 菜单新建的节点默认放在视口中心；中心被占时就近挪到下方或右侧的空位。
 * 挪完后节点中心超出 visible 范围就留在中心：重叠总比新节点出现在视口外、用户找不到好。
 */
export function findVisibleNodePosition(nodes: CanvasNodeData[], preferred: Position, size: Size, visible: { left: number; top: number; right: number; bottom: number }): Position {
    const inView = (position: Position) => {
        const x = position.x + size.width / 2, y = position.y + size.height / 2;
        return x >= visible.left && x <= visible.right && y >= visible.top && y <= visible.bottom;
    };
    const distance = (position: Position) => Math.abs(position.x - preferred.x) + Math.abs(position.y - preferred.y);
    return [resolveCollisions(nodes, preferred, size, "down"), resolveCollisions(nodes, preferred, size, "right")]
        .filter(inView).sort((a, b) => distance(a) - distance(b))[0] ?? preferred;
}

// 分别沿下方和右侧求出最近空位，再选择移动距离更短的方向，避免生成组覆盖已有节点。
function resolveCollisions(nodes: CanvasNodeData[], preferred: Position, groupSize: Size, direction: "down" | "right"): Position {
    const candidate = { ...preferred };
    for (let attempt = 0; attempt <= nodes.length; attempt += 1) {
        const collisions = nodes.filter((node) => rectanglesOverlap(candidate, groupSize, node.position, node));
        if (!collisions.length) return candidate;
        if (direction === "down") candidate.y = Math.max(...collisions.map((node) => node.position.y + node.height + NODE_CLEARANCE));
        else candidate.x = Math.max(...collisions.map((node) => node.position.x + node.width + NODE_CLEARANCE));
    }
    return candidate;
}

function rectanglesOverlap(firstPosition: Position, firstSize: Size, secondPosition: Position, secondSize: Size) {
    return !(
        firstPosition.x + firstSize.width + NODE_CLEARANCE <= secondPosition.x ||
        firstPosition.x >= secondPosition.x + secondSize.width + NODE_CLEARANCE ||
        firstPosition.y + firstSize.height + NODE_CLEARANCE <= secondPosition.y ||
        firstPosition.y >= secondPosition.y + secondSize.height + NODE_CLEARANCE
    );
}
