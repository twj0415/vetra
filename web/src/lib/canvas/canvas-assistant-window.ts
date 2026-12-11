export type AssistantWindowRect = { x: number; y: number; width: number; height: number };
export type AssistantWindowBounds = { width: number; height: number };
export type AssistantWindowEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const INSET = 12;
/** 首次打开时从顶栏下方开始，不盖住右上角的搜索、版本和助手按钮。 */
const DEFAULT_TOP = 60;
/** 视口太矮时顶栏让位给窗口高度，仍从边距处开始。 */
const DEFAULT_TOP_MIN_HEIGHT = 480;
const finite = (value: number, fallback: number) => Number.isFinite(value) ? value : fallback;

export function clampAssistantWindow(rect: AssistantWindowRect | null, bounds: AssistantWindowBounds): AssistantWindowRect {
    const inset = Math.min(INSET, Math.max(0, Math.min(bounds.width, bounds.height) / 4));
    const defaultTop = bounds.height >= DEFAULT_TOP_MIN_HEIGHT ? DEFAULT_TOP : inset;
    const maxWidth = Math.max(1, bounds.width - inset * 2);
    const maxHeight = Math.max(1, bounds.height - inset * 2);
    const width = Math.min(maxWidth, Math.max(Math.min(320, maxWidth), finite(rect?.width ?? 400, 400)));
    const defaultHeight = Math.max(1, bounds.height - defaultTop - inset);
    const height = Math.min(maxHeight, Math.max(Math.min(360, maxHeight), finite(rect?.height ?? defaultHeight, defaultHeight)));
    return {
        width, height,
        x: Math.min(bounds.width - width - inset, Math.max(inset, finite(rect?.x ?? bounds.width - width - inset, inset))),
        y: Math.min(bounds.height - height - inset, Math.max(inset, finite(rect?.y ?? defaultTop, inset))),
    };
}

export function resizeAssistantWindow(rect: AssistantWindowRect, edge: AssistantWindowEdge, dx: number, dy: number, bounds: AssistantWindowBounds): AssistantWindowRect {
    const next = { ...rect };
    const minWidth = Math.min(320, Math.max(1, bounds.width - INSET * 2));
    const minHeight = Math.min(360, Math.max(1, bounds.height - INSET * 2));
    if (edge.includes("w")) {
        next.x = Math.max(INSET, Math.min(rect.x + dx, rect.x + rect.width - minWidth));
        next.width = rect.x + rect.width - next.x;
    }
    if (edge.includes("e")) next.width = Math.min(bounds.width - rect.x - INSET, Math.max(minWidth, rect.width + dx));
    if (edge.includes("n")) {
        next.y = Math.max(INSET, Math.min(rect.y + dy, rect.y + rect.height - minHeight));
        next.height = rect.y + rect.height - next.y;
    }
    if (edge.includes("s")) next.height = Math.min(bounds.height - rect.y - INSET, Math.max(minHeight, rect.height + dy));
    return clampAssistantWindow(next, bounds);
}
