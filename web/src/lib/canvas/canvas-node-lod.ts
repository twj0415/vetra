/**
 * 节点渲染细节档位：
 * - full：完整内容和交互控件；
 * - preview：只画缩略图（无缩略图时退回外壳），用于概览缩放或即将进入视口的缓冲节点；
 * - shell：只画类型图标和标题，用于离视口较远的保留节点。
 */
export type CanvasNodeRenderLOD = "shell" | "preview" | "full";

// 进入和退出概览用不同阈值，避免在边界附近来回挂载、卸载编辑器。
export function canvasOverviewMode(scale: number, previous: boolean) {
    return previous ? scale < 0.27 : scale < 0.23;
}

export function resolveCanvasNodeLOD(overview: boolean, inView: boolean, inEntry: boolean, editing: boolean): CanvasNodeRenderLOD {
    if (editing) return "full";
    if (inView) return overview ? "preview" : "full";
    return inEntry ? "preview" : "shell";
}
