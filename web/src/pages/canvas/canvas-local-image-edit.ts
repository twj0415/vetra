import { assertUserScope, captureUserScope, isUserScopeAbandonedError, type CapturedUserScope } from "@/lib/user-scope-guard";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import { getErrorMessage } from "@/lib/errors";

export type LocalImageEditResult = { nodes: CanvasNodeData[]; connections: CanvasConnection[] };
export type LocalImageEditContext = { canvasId: string; nodes: CanvasNodeData[]; readOnly: boolean };
export type LocalImageEditGuard = {
    expectedScope: CapturedUserScope;
    signal: AbortSignal;
    assertCurrent: () => void;
};

export class CanvasImageEditExpiredError extends Error {
    constructor() {
        super("原图已被替换、删除或画布已变为只读，本次图片处理已停止");
        this.name = "CanvasImageEditExpiredError";
    }
}

export class CanvasImageEditSaveError extends Error {
    constructor(error: unknown, readonly retrySave: () => Promise<void>) {
        super(getErrorMessage(error, "画布保存失败"));
        this.name = "CanvasImageEditSaveError";
    }
}

function imageSourceKey(node: CanvasNodeData) {
    return JSON.stringify([node.type, node.metadata?.storageKey, node.metadata?.content, node.metadata?.primaryImageId]);
}

export function createLocalImageEditGuard(
    canvasId: string,
    source: CanvasNodeData,
    signal: AbortSignal,
    getLive: () => LocalImageEditContext,
): LocalImageEditGuard {
    const expectedScope = captureUserScope();
    const sourceKey = imageSourceKey(source);
    const assertCurrent = () => {
        signal.throwIfAborted();
        assertUserScope(expectedScope);
        const live = getLive();
        if (live.canvasId !== canvasId) throw new DOMException("画布已切换", "AbortError");
        const current = live.nodes.find((node) => node.id === source.id);
        if (live.readOnly || !current || current.type !== CanvasNodeType.Image || imageSourceKey(current) !== sourceKey) throw new CanvasImageEditExpiredError();
    };
    assertCurrent();
    return { expectedScope, signal, assertCurrent };
}

export function isLocalImageEditStopped(error: unknown) {
    return isUserScopeAbandonedError(error) || error instanceof CanvasImageEditExpiredError || error instanceof Error && error.name === "AbortError";
}

/** Only the save phase is retryable: produced resources and node IDs stay fixed. */
export async function runLocalImageEdit(
    guard: LocalImageEditGuard,
    prepare: () => Promise<LocalImageEditResult>,
    deps: {
        publish: (result: LocalImageEditResult) => void;
        getLiveNodes: () => CanvasNodeData[];
        persist: (result: LocalImageEditResult, options: LocalImageEditGuard) => Promise<unknown>;
    },
): Promise<void> {
    guard.assertCurrent();
    const result = await prepare();
    guard.assertCurrent();
    if (!result.nodes.length) throw new Error("没有生成可保存的图片");
    deps.publish(result);
    const resultKeys = new Map(result.nodes.map((node) => [node.id, imageSourceKey(node)]));
    const assertCanSave = () => {
        guard.assertCurrent();
        const current = new Map(deps.getLiveNodes().map((node) => [node.id, node]));
        for (const [id, key] of resultKeys) {
            const live = current.get(id);
            if (!live || imageSourceKey(live) !== key) throw new CanvasImageEditExpiredError();
        }
    };
    let saving: Promise<void> | undefined;
    let saved = false;
    const save = (): Promise<void> => {
        if (saved) return Promise.resolve();
        if (saving) return saving;
        saving = (async () => {
            assertCanSave();
            // Keep edits made after publication (for example moving or renaming a result).
            const current = new Map(deps.getLiveNodes().map((node) => [node.id, node]));
            await deps.persist({ ...result, nodes: result.nodes.map((node) => current.get(node.id)!) }, { ...guard, assertCurrent: assertCanSave });
            assertCanSave();
            saved = true;
        })().finally(() => { saving = undefined; });
        return saving;
    };
    try {
        await save();
    } catch (error) {
        if (isLocalImageEditStopped(error)) throw error;
        throw new CanvasImageEditSaveError(error, save);
    }
}
