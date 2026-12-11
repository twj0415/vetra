import { canvasNodeBounds, type CanvasSpatialBounds, type CanvasSpatialIndex } from "@/lib/canvas/canvas-spatial-index";
import type { CanvasNodeData } from "@/types/canvas";

export const intersectsCanvasBounds = (a: CanvasSpatialBounds, b: CanvasSpatialBounds) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;

/**
 * 预算只能裁减屏外预加载，不能裁掉屏内节点或正在交互的节点。
 * 空间索引带上限查询时按网格从左上角开始取，缩小视图时屏外的左上区域会先占满名额，
 * 所以这里先取保留区内全部候选，再按“屏内 / 强制 → 屏外缓冲”的顺序套用预算。
 */
export function selectCanvasVisibleNodes({
    index,
    nodeById,
    view,
    enter,
    retain,
    hiddenIds,
    retainedIds,
    forcedIds,
    budget,
}: {
    index: CanvasSpatialIndex<string>;
    nodeById: ReadonlyMap<string, CanvasNodeData>;
    view: CanvasSpatialBounds;
    enter: CanvasSpatialBounds;
    retain: CanvasSpatialBounds;
    hiddenIds: ReadonlySet<string>;
    retainedIds: ReadonlySet<string>;
    forcedIds: ReadonlySet<string>;
    budget: number;
}) {
    // 先做语义过滤再预算；折叠子图和屏外缓冲区不能抢占真正可见节点的名额。
    const ids = new Set([...index.query(retain), ...forcedIds]);
    const candidates: Array<{ node: CanvasNodeData; visible: boolean }> = [];
    let visibleCount = 0;
    for (const id of ids) {
        const node = nodeById.get(id);
        if (!node || hiddenIds.has(id)) continue;
        const bounds = canvasNodeBounds(node);
        if (forcedIds.has(id) || intersectsCanvasBounds(bounds, view)) {
            candidates.push({ node, visible: true });
            visibleCount += 1;
        } else if (retainedIds.has(id) || intersectsCanvasBounds(bounds, enter)) {
            candidates.push({ node, visible: false });
        }
    }
    // 输出保持文档顺序：节点叠放只按交互顺序重排，未交互节点的相对顺序不能被预算打乱。
    let overscanBudget = Math.max(0, budget - visibleCount);
    const result: CanvasNodeData[] = [];
    for (const candidate of candidates) {
        if (candidate.visible) result.push(candidate.node);
        else if (overscanBudget > 0) {
            result.push(candidate.node);
            overscanBudget -= 1;
        }
    }
    return result;
}
