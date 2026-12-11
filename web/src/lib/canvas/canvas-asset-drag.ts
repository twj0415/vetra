import type { InsertAssetPayload } from "@/components/canvas/asset-picker-modal";

/**
 * 从资产面板拖到画布：DataTransfer 只带一次性令牌，落点凭令牌取回插入载荷。
 * 载荷可能需要异步补全（项目资产要先读服务端记录），所以存的是解析函数。
 */
export const CANVAS_ASSET_DND_TYPE = "application/x-vetra-canvas-asset";

type CanvasAssetDragEntry = { resolve: () => Promise<InsertAssetPayload[]> | InsertAssetPayload[]; createdAt: number };

const DRAG_TTL_MS = 2 * 60 * 1000;
const entries = new Map<string, CanvasAssetDragEntry>();
let sequence = 0;

export function registerCanvasAssetDrag(resolve: CanvasAssetDragEntry["resolve"]) {
    const now = Date.now();
    for (const [token, entry] of entries) if (now - entry.createdAt > DRAG_TTL_MS) entries.delete(token);
    sequence += 1;
    const token = `canvas-asset-${now.toString(36)}-${sequence}`;
    entries.set(token, { resolve, createdAt: now });
    return token;
}

/** 取出后即作废；拖到画布外放下的令牌会在下次注册时过期清理。 */
export function takeCanvasAssetDrag(token: string) {
    const entry = entries.get(token);
    entries.delete(token);
    if (!entry || Date.now() - entry.createdAt > DRAG_TTL_MS) return null;
    return entry.resolve;
}

export function hasCanvasAssetDrag(types: readonly string[]) {
    return types.includes(CANVAS_ASSET_DND_TYPE);
}
