import { canvasNodeResourceId, canvasNodesMissingResourceAssetBinding } from "@/lib/canvas/canvas-node-asset";
import { assertUserScope, captureUserScope, isUserScopeAbandonedError, type CapturedUserScope } from "@/lib/user-scope-guard";
import type { CanvasNodeAssetResult } from "@/services/project-asset-sync";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";
import { getErrorMessage } from "@/lib/errors";

export class CanvasMediaPersistUnconfirmedError extends Error {
    constructor() {
        super("素材还没有保存完成，无法写入画布，请稍后重试");
        this.name = "CanvasMediaPersistUnconfirmedError";
    }
}

function throwIfAborted(signal?: AbortSignal) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
}

function isPersistStop(error: unknown) {
    return isUserScopeAbandonedError(error) || (error instanceof Error && error.name === "AbortError") || error instanceof CanvasMediaPersistUnconfirmedError;
}

function mediaSourceKey(node: CanvasNodeData) {
    return JSON.stringify([node.type, canvasNodeResourceId(node) || node.metadata?.storageKey || node.metadata?.content || ""]);
}

function sameConnection(left: CanvasConnection, right: CanvasConnection) {
    return left.fromNodeId === right.fromNodeId && left.toNodeId === right.toNodeId
        && left.fromHandleId === right.fromHandleId && left.toHandleId === right.toHandleId;
}

export type PersistOwnedCanvasMediaNodesInput = {
    canvasId: string;
    domainProjectId?: string;
    mediaNodes: CanvasNodeData[];
    mediaConnections?: CanvasConnection[];
    expectedScope?: CapturedUserScope;
    signal?: AbortSignal;
    assertCurrent?: () => void;
    requireConfirmedAssets?: boolean;
};

export type PersistOwnedCanvasMediaNodesStore = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
};

export type PersistOwnedCanvasMediaNodesDeps = {
    ensureCanvasNodeAsset: (options: {
        canvasId: string;
        domainProjectId?: string;
        node: CanvasNodeData;
        source: "canvas-manual";
        signal?: AbortSignal;
        expectedScope?: CapturedUserScope;
    }) => Promise<CanvasNodeAssetResult>;
    getStoredProject: (canvasId: string) => PersistOwnedCanvasMediaNodesStore | undefined;
    hasProject: (canvasId: string) => boolean;
    openProject?: (canvasId: string, expectedScope: CapturedUserScope) => Promise<unknown>;
    updateProject: (canvasId: string, patch: PersistOwnedCanvasMediaNodesStore) => void;
    flushPersistence: (expectedScope: CapturedUserScope) => Promise<void>;
    syncSnapshot?: (canvasId: string, patch: PersistOwnedCanvasMediaNodesStore, expectedScope: CapturedUserScope) => Promise<unknown>;
    readSavedProject?: (canvasId: string, expectedScope: CapturedUserScope) => Promise<{ nodes: CanvasNodeData[]; connections?: CanvasConnection[] } | undefined>;
    setNodes: (updater: (current: CanvasNodeData[]) => CanvasNodeData[]) => void;
    getLiveProjectId: () => string;
    getLiveNodes: () => CanvasNodeData[];
    getLiveConnections: () => CanvasConnection[];
    isLocalWorkspace: () => boolean;
    warn?: (message: string) => void;
    error?: (message: string) => void;
};

export async function persistOwnedCanvasMediaNodes(
    input: PersistOwnedCanvasMediaNodesInput,
    deps: PersistOwnedCanvasMediaNodesDeps,
): Promise<Map<string, string>> {
    const expected = input.expectedScope ?? captureUserScope();
    const originalProjectId = input.canvasId;
    const mediaConnections = input.mediaConnections ?? [];
    const assetIds = new Map<string, string>();
    const boundSources = new Map<string, string>();
    const strict = input.requireConfirmedAssets === true;

    const assertPersistOwnership = () => {
        throwIfAborted(input.signal);
        assertUserScope(expected);
        input.assertCurrent?.();
        if (deps.getLiveProjectId() !== originalProjectId) {
            throw new DOMException("Aborted", "AbortError");
        }
    };

    const persistAsset = async (node: CanvasNodeData, required: boolean) => {
        assertPersistOwnership();
        try {
            const result = await deps.ensureCanvasNodeAsset({
                canvasId: originalProjectId,
                domainProjectId: input.domainProjectId,
                node,
                source: "canvas-manual",
                signal: input.signal,
                expectedScope: expected,
            });
            assertPersistOwnership();
            if (!result.confirmed || !result.assetId) throw new CanvasMediaPersistUnconfirmedError();
            if (strict) {
                const live = deps.getLiveNodes().find((item) => item.id === node.id);
                if (live && mediaSourceKey(live) !== mediaSourceKey(node)) throw new Error("素材绑定期间图片已被替换，请重新保存");
            }
            assetIds.set(node.id, result.assetId);
            boundSources.set(node.id, mediaSourceKey(node));
            return result.assetId;
        } catch (error) {
            if (isPersistStop(error)) throw error;
            assertPersistOwnership();
            const details = getErrorMessage(error, "未知错误");
            if (required) {
                deps.warn?.(`已有媒体节点尚未完成素材库绑定，无法保存本次结果：${details}`);
                throw error;
            }
            deps.warn?.(`媒体节点已创建，但素材库写入失败：${details}`);
            return undefined;
        }
    };

    for (const mediaNode of input.mediaNodes) {
        await persistAsset(mediaNode, input.requireConfirmedAssets ?? false);
    }

    assertPersistOwnership();
    const latestNodes = new Map(deps.getLiveNodes().map((node) => [node.id, node]));
    const storedProject = deps.getStoredProject(originalProjectId);
    for (const node of strict ? [] : storedProject?.nodes || []) {
        if (!latestNodes.has(node.id)) latestNodes.set(node.id, node);
    }
    for (const mediaNode of input.mediaNodes) {
        const assetId = assetIds.get(mediaNode.id);
        const current = strict ? latestNodes.get(mediaNode.id) : mediaNode;
        if (!current || strict && mediaSourceKey(current) !== mediaSourceKey(mediaNode)) throw new Error("图片处理结果已被删除或替换，请重新操作");
        latestNodes.set(mediaNode.id, assetId ? { ...current, metadata: { ...current.metadata, assetId } } : current);
    }
    for (const [id, node] of latestNodes.entries()) {
        if (node.metadata?.assetId) continue;
        const primaryId = node.metadata?.isBatchRoot ? node.metadata.primaryImageId : undefined;
        const primaryNode = primaryId ? latestNodes.get(primaryId) : undefined;
        const primaryAssetId = primaryId ? (assetIds.get(primaryId) || primaryNode?.metadata?.assetId) : undefined;
        const rootResourceId = canvasNodeResourceId(node);
        const primaryResourceId = primaryNode ? canvasNodeResourceId(primaryNode) : "";
        if (primaryAssetId && rootResourceId && primaryResourceId && rootResourceId === primaryResourceId) {
            assetIds.set(id, primaryAssetId);
            boundSources.set(id, mediaSourceKey(node));
            latestNodes.set(id, { ...node, metadata: { ...node.metadata, assetId: primaryAssetId } });
        }
    }

    for (const node of canvasNodesMissingResourceAssetBinding([...latestNodes.values()])) {
        const assetId = await persistAsset(node, true);
        if (assetId) latestNodes.set(node.id, { ...node, metadata: { ...node.metadata, assetId } });
    }

    assertPersistOwnership();
    if (assetIds.size > 0) {
        deps.setNodes((current) => current.map((item) => {
            const assetId = assetIds.get(item.id);
            return assetId && (!strict || boundSources.get(item.id) === mediaSourceKey(item)) ? { ...item, metadata: { ...item.metadata, assetId } } : item;
        }));
    }

    assertPersistOwnership();
    if (!deps.hasProject(originalProjectId) && deps.isLocalWorkspace()) {
        await deps.openProject?.(originalProjectId, expected);
        assertPersistOwnership();
    }
    if (!deps.hasProject(originalProjectId)) {
        throw new Error("当前画布未载入本地作品库，无法保存媒体结果");
    }

    assertPersistOwnership();
    const storedAfterOpen = deps.getStoredProject(originalProjectId);
    const latestConnections = new Map((strict ? [] : storedAfterOpen?.connections || []).map((connection) => [connection.id, connection]));
    for (const connection of deps.getLiveConnections()) latestConnections.set(connection.id, connection);
    for (const connection of mediaConnections) {
        if (strict) {
            const current = latestConnections.get(connection.id);
            if (!current || !sameConnection(current, connection)) throw new Error("图片处理结果的连线已被删除或修改，请确认后重新操作");
        } else latestConnections.set(connection.id, connection);
    }
    if (strict) {
        // Asset uploads may take time. Rebuild from the live graph so edits and deletions survive.
        latestNodes.clear();
        for (const node of deps.getLiveNodes()) {
            const assetId = assetIds.get(node.id);
            const matches = boundSources.get(node.id) === mediaSourceKey(node);
            latestNodes.set(node.id, assetId && matches ? { ...node, metadata: { ...node.metadata, assetId } } : node);
        }
        for (const node of input.mediaNodes) {
            const current = latestNodes.get(node.id);
            if (!current || mediaSourceKey(current) !== mediaSourceKey(node) || current.metadata?.assetId !== assetIds.get(node.id)) {
                throw new Error("图片处理结果已变化，无法确认保存，请重新操作");
            }
        }
        if (canvasNodesMissingResourceAssetBinding([...latestNodes.values()]).length) throw new Error("画布中仍有未绑定素材的媒体，请重新保存");
        for (const [id, connection] of latestConnections) {
            if (!latestNodes.has(connection.fromNodeId) || !latestNodes.has(connection.toNodeId)) latestConnections.delete(id);
        }
    }
    const snapshot = { nodes: [...latestNodes.values()], connections: [...latestConnections.values()] };
    deps.updateProject(originalProjectId, snapshot);
    try {
        assertPersistOwnership();
        await deps.flushPersistence(expected);
        assertPersistOwnership();
        if (deps.isLocalWorkspace()) {
            await deps.syncSnapshot?.(originalProjectId, snapshot, expected);
            assertPersistOwnership();
            const saved = await deps.readSavedProject?.(originalProjectId, expected);
            assertPersistOwnership();
            if (!saved || input.mediaNodes.some((node) => !saved.nodes.some((savedNode) => savedNode.id === node.id))) {
                throw new Error("本地作品库回读校验未包含刚生成的媒体节点");
            }
            if (strict) {
                const savedNodes = new Map(saved.nodes.map((node) => [node.id, node]));
                for (const node of input.mediaNodes) {
                    const savedNode = savedNodes.get(node.id)!;
                    if (mediaSourceKey(savedNode) !== mediaSourceKey(node) || savedNode.metadata?.assetId !== assetIds.get(node.id)) {
                        throw new Error("本地作品库回读的图片资源或素材绑定不一致，请重试保存");
                    }
                }
                const savedConnections = new Map((saved.connections || []).map((connection) => [connection.id, connection]));
                if (mediaConnections.some((connection) => {
                    const savedConnection = savedConnections.get(connection.id);
                    return !savedConnection || !sameConnection(savedConnection, connection);
                })) throw new Error("本地作品库回读缺少图片处理的派生连线，请重试保存");
            }
        }
    } catch (error) {
        if (isPersistStop(error)) throw error;
        assertPersistOwnership();
        deps.error?.(`媒体结果已生成，但本地画布保存失败：${getErrorMessage(error, "未知错误")}`);
        throw error;
    }
    return assetIds;
}
