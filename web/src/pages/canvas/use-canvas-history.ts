import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

import type { CanvasAppearance } from "@/lib/canvas/canvas-appearance";
import type { CanvasBackgroundMode } from "@/lib/canvas-theme";
import type { CanvasAssistantSession, CanvasConnection, CanvasNodeData, ContextMenuState } from "@/types/canvas";

export type CanvasHistorySnapshot = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    canvasAppearance: CanvasAppearance;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
};

type EntityChange<T> = {
    id: string;
    before?: T;
    after?: T;
};

type EntityPatch<T> = {
    changes: EntityChange<T>[];
    beforeOrder?: string[];
    afterOrder?: string[];
};

type ValuePatch<T> = {
    before: T;
    after: T;
};

type CanvasHistoryPatch = {
    nodes?: EntityPatch<CanvasNodeData>;
    connections?: EntityPatch<CanvasConnection>;
    chatSessions?: EntityPatch<CanvasAssistantSession>;
    activeChatId?: ValuePatch<string | null>;
    canvasAppearance?: ValuePatch<CanvasAppearance>;
    backgroundMode?: ValuePatch<CanvasBackgroundMode>;
    showImageInfo?: ValuePatch<boolean>;
};

type UseCanvasHistoryOptions = CanvasHistorySnapshot & {
    projectLoaded: boolean;
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    setConnections: Dispatch<SetStateAction<CanvasConnection[]>>;
    setChatSessions: Dispatch<SetStateAction<CanvasAssistantSession[]>>;
    setActiveChatId: Dispatch<SetStateAction<string | null>>;
    applyCanvasAppearance: (appearance: CanvasAppearance) => void;
    setBackgroundMode: Dispatch<SetStateAction<CanvasBackgroundMode>>;
    setShowImageInfo: Dispatch<SetStateAction<boolean>>;
    setSelectedNodeIds: Dispatch<SetStateAction<Set<string>>>;
    setSelectedConnectionId: Dispatch<SetStateAction<string | null>>;
    setContextMenu: Dispatch<SetStateAction<ContextMenuState | null>>;
};

export function useCanvasHistory({
    projectLoaded,
    nodes,
    connections,
    chatSessions,
    activeChatId,
    canvasAppearance,
    backgroundMode,
    showImageInfo,
    setNodes,
    setConnections,
    setChatSessions,
    setActiveChatId,
    applyCanvasAppearance,
    setBackgroundMode,
    setShowImageInfo,
    setSelectedNodeIds,
    setSelectedConnectionId,
    setContextMenu,
}: UseCanvasHistoryOptions) {
    const historyRef = useRef<{ past: CanvasHistoryPatch[]; future: CanvasHistoryPatch[] }>({ past: [], future: [] });
    const lastHistoryRef = useRef<CanvasHistorySnapshot | null>(null);
    const historyCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const applyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const applyingHistoryRef = useRef(false);
    const historyPausedRef = useRef(false);
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });

    const createHistorySnapshot = useCallback(
        (): CanvasHistorySnapshot => ({ nodes, connections, chatSessions, activeChatId, canvasAppearance, backgroundMode, showImageInfo }),
        [activeChatId, backgroundMode, canvasAppearance, chatSessions, connections, nodes, showImageInfo],
    );

    const clearCommitTimer = useCallback(() => {
        if (!historyCommitTimerRef.current) return;
        clearTimeout(historyCommitTimerRef.current);
        historyCommitTimerRef.current = null;
    }, []);

    const resetHistory = useCallback((snapshot: CanvasHistorySnapshot) => {
        clearCommitTimer();
        if (applyTimerRef.current) {
            clearTimeout(applyTimerRef.current);
            applyTimerRef.current = null;
        }
        historyRef.current = { past: [], future: [] };
        lastHistoryRef.current = snapshot;
        applyingHistoryRef.current = false;
        historyPausedRef.current = false;
        setHistoryState({ canUndo: false, canRedo: false });
    }, [clearCommitTimer]);

    const applyHistorySnapshot = useCallback((snapshot: CanvasHistorySnapshot) => {
        clearCommitTimer();
        applyingHistoryRef.current = true;
        lastHistoryRef.current = snapshot;
        setNodes(snapshot.nodes);
        setConnections(snapshot.connections);
        setChatSessions(snapshot.chatSessions);
        setActiveChatId(snapshot.activeChatId);
        applyCanvasAppearance(snapshot.canvasAppearance);
        setBackgroundMode(snapshot.backgroundMode);
        setShowImageInfo(snapshot.showImageInfo);
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        if (applyTimerRef.current) clearTimeout(applyTimerRef.current);
        applyTimerRef.current = setTimeout(() => {
            applyingHistoryRef.current = false;
            applyTimerRef.current = null;
            setHistoryState({ canUndo: historyRef.current.past.length > 0, canRedo: historyRef.current.future.length > 0 });
        });
    }, [applyCanvasAppearance, clearCommitTimer, setActiveChatId, setBackgroundMode, setChatSessions, setConnections, setContextMenu, setNodes, setSelectedConnectionId, setSelectedNodeIds, setShowImageInfo]);

    /**
     * 外部写入（内置助手回合、CLI/MCP 操作）投影到编辑器时，把结果当成新的历史基线。
     *
     * 三件事必须一起做，否则用户按 Ctrl+Z 会倒退外部刚写入的内容：
     * 1. 仍在防抖窗口内的本地编辑先按原样落成历史（只用合并前的编辑器状态，
     *    绝不把外部内容算成用户这次编辑）；
     * 2. 基线推进到合并后的快照；
     * 3. 用既有的 applyingHistoryRef 机制跳过这次由外部内容引起的状态变化，
     *    否则防抖提交会把「外部变化」再记成一条可撤销的用户编辑。
     */
    const adoptExternalSnapshot = useCallback((overrides: Pick<CanvasHistorySnapshot, "nodes" | "connections">) => {
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
            const last = lastHistoryRef.current;
            if (last) {
                const pendingPatch = createCanvasHistoryPatch(last, createHistorySnapshot());
                if (pendingPatch) historyRef.current.past = [...historyRef.current.past.slice(-49), pendingPatch];
            }
        }
        applyingHistoryRef.current = true;
        if (applyTimerRef.current) clearTimeout(applyTimerRef.current);
        applyTimerRef.current = setTimeout(() => {
            applyingHistoryRef.current = false;
            applyTimerRef.current = null;
        }, 300);
        lastHistoryRef.current = { ...createHistorySnapshot(), nodes: overrides.nodes, connections: overrides.connections };
        historyRef.current.future = [];
        setHistoryState({ canUndo: historyRef.current.past.length > 0, canRedo: false });
    }, [createHistorySnapshot]);

    const undoCanvas = useCallback(() => {
        const patch = historyRef.current.past.pop();
        const current = lastHistoryRef.current;
        if (!patch || !current) return;
        historyRef.current.future.push(patch);
        applyHistorySnapshot(applyCanvasHistoryPatch(current, patch, "before"));
    }, [applyHistorySnapshot]);

    const redoCanvas = useCallback(() => {
        const patch = historyRef.current.future.pop();
        const current = lastHistoryRef.current;
        if (!patch || !current) return;
        historyRef.current.past.push(patch);
        applyHistorySnapshot(applyCanvasHistoryPatch(current, patch, "after"));
    }, [applyHistorySnapshot]);

    const getHistoryCleanupContext = useCallback(() => ({ history: historyRef.current, lastHistory: lastHistoryRef.current }), []);

    useEffect(() => {
        if (!projectLoaded || applyingHistoryRef.current || historyPausedRef.current) return;
        const next = createHistorySnapshot();
        const previous = lastHistoryRef.current;
        if (!previous || snapshotsShareReferences(previous, next)) return;

        clearCommitTimer();
        historyCommitTimerRef.current = setTimeout(() => {
            const current = createHistorySnapshot();
            const last = lastHistoryRef.current;
            if (!last) return;
            const patch = createCanvasHistoryPatch(last, current);
            historyCommitTimerRef.current = null;
            lastHistoryRef.current = current;
            if (!patch) return;
            // 上传、生成、本地编辑落地后，后台才补写素材绑定、记录图片真实尺寸；这些不是用户编辑，
            // 单独成一步会让第一次 Ctrl+Z 看起来什么都没发生。并进上一条记录，不占撤销步数。
            if (isBackgroundMetadataPatch(patch)) {
                foldIntoLatestPatch(historyRef.current.past, patch);
                return;
            }
            historyRef.current.past = [...historyRef.current.past.slice(-49), patch];
            historyRef.current.future = [];
            setHistoryState({ canUndo: true, canRedo: false });
        }, 180);

        return clearCommitTimer;
    }, [clearCommitTimer, createHistorySnapshot, projectLoaded]);

    useEffect(() => () => {
        clearCommitTimer();
        if (applyTimerRef.current) clearTimeout(applyTimerRef.current);
    }, [clearCommitTimer]);

    return { adoptExternalSnapshot, getHistoryCleanupContext, historyPausedRef, historyState, redoCanvas, resetHistory, undoCanvas };
}

function snapshotsShareReferences(before: CanvasHistorySnapshot, after: CanvasHistorySnapshot) {
    return before.nodes === after.nodes
        && before.connections === after.connections
        && before.chatSessions === after.chatSessions
        && before.activeChatId === after.activeChatId
        && before.canvasAppearance === after.canvasAppearance
        && before.backgroundMode === after.backgroundMode
        && before.showImageInfo === after.showImageInfo;
}

/** 只由后台写入、用户看不出变化的节点元数据：素材绑定和图片真实尺寸。 */
const BACKGROUND_METADATA_KEYS = new Set(["assetId", "naturalWidth", "naturalHeight"]);
/** 节点时间戳由编辑器随每次写入补记（canvas-node-timestamps），不算用户编辑。 */
const NODE_TIMESTAMP_KEYS = new Set(["createdAt", "updatedAt"]);

function sameHistoryValue(left: unknown, right: unknown) {
    if (Object.is(left, right)) return true;
    if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
    try {
        return JSON.stringify(left) === JSON.stringify(right);
    } catch {
        return false;
    }
}

function onlyBackgroundMetadataChanged(before: CanvasNodeData, after: CanvasNodeData) {
    const beforeRecord = before as unknown as Record<string, unknown>;
    const afterRecord = after as unknown as Record<string, unknown>;
    for (const key of new Set([...Object.keys(beforeRecord), ...Object.keys(afterRecord)])) {
        if (key === "metadata" || NODE_TIMESTAMP_KEYS.has(key)) continue;
        if (!sameHistoryValue(beforeRecord[key], afterRecord[key])) return false;
    }
    const beforeMetadata = (before.metadata || {}) as Record<string, unknown>;
    const afterMetadata = (after.metadata || {}) as Record<string, unknown>;
    for (const key of new Set([...Object.keys(beforeMetadata), ...Object.keys(afterMetadata)])) {
        if (BACKGROUND_METADATA_KEYS.has(key)) continue;
        if (!sameHistoryValue(beforeMetadata[key], afterMetadata[key])) return false;
    }
    return true;
}

/**
 * 不算用户编辑的节点变化：后台补写的元数据，以及上传占位节点在上传结束时被替换成结果（含进度）。
 * 后者单独成一步时，撤销会退回一个永远停在「上传中」的占位节点。
 */
function isBackgroundMetadataPatch(patch: CanvasHistoryPatch) {
    const { nodes, ...rest } = patch;
    if (!nodes || nodes.beforeOrder || nodes.afterOrder || Object.values(rest).some(Boolean)) return false;
    return nodes.changes.length > 0 && nodes.changes.every((change) => change.before && change.after && (change.before.metadata?.fileUpload === "uploading" || onlyBackgroundMetadataChanged(change.before, change.after)));
}

/**
 * 把这次变化合进最近一条改过该节点的记录的“之后”状态，重做时结果和绑定一起回来；
 * 撤销栈里找不到时只推进基线（节点此时的状态由更早的记录决定）。
 */
function foldIntoLatestPatch(past: CanvasHistoryPatch[], patch: CanvasHistoryPatch) {
    if (!patch.nodes) return;
    for (const change of patch.nodes.changes) {
        for (let index = past.length - 1; index >= 0; index -= 1) {
            const target = past[index].nodes?.changes.find((item) => item.id === change.id);
            if (!target) continue;
            if (target.after === change.before) target.after = change.after;
            break;
        }
    }
}

function createCanvasHistoryPatch(before: CanvasHistorySnapshot, after: CanvasHistorySnapshot): CanvasHistoryPatch | null {
    const patch: CanvasHistoryPatch = {};
    patch.nodes = createEntityPatch(before.nodes, after.nodes);
    patch.connections = createEntityPatch(before.connections, after.connections);
    patch.chatSessions = createEntityPatch(before.chatSessions, after.chatSessions);
    if (before.activeChatId !== after.activeChatId) patch.activeChatId = { before: before.activeChatId, after: after.activeChatId };
    if (before.canvasAppearance !== after.canvasAppearance) patch.canvasAppearance = { before: before.canvasAppearance, after: after.canvasAppearance };
    if (before.backgroundMode !== after.backgroundMode) patch.backgroundMode = { before: before.backgroundMode, after: after.backgroundMode };
    if (before.showImageInfo !== after.showImageInfo) patch.showImageInfo = { before: before.showImageInfo, after: after.showImageInfo };
    return Object.values(patch).some(Boolean) ? patch : null;
}

function createEntityPatch<T extends { id: string }>(before: T[], after: T[]): EntityPatch<T> | undefined {
    const beforeById = new Map(before.map((item) => [item.id, item]));
    const afterById = new Map(after.map((item) => [item.id, item]));
    const ids = new Set([...beforeById.keys(), ...afterById.keys()]);
    const changes: EntityChange<T>[] = [];
    ids.forEach((id) => {
        const beforeItem = beforeById.get(id);
        const afterItem = afterById.get(id);
        if (beforeItem !== afterItem) changes.push({ id, before: beforeItem, after: afterItem });
    });

    const beforeOrder = before.map((item) => item.id);
    const afterOrder = after.map((item) => item.id);
    const orderChanged = beforeOrder.length !== afterOrder.length || beforeOrder.some((id, index) => id !== afterOrder[index]);
    if (!changes.length && !orderChanged) return undefined;
    return {
        changes,
        beforeOrder: orderChanged ? beforeOrder : undefined,
        afterOrder: orderChanged ? afterOrder : undefined,
    };
}

function applyCanvasHistoryPatch(snapshot: CanvasHistorySnapshot, patch: CanvasHistoryPatch, side: "before" | "after"): CanvasHistorySnapshot {
    return {
        nodes: patch.nodes ? applyEntityPatch(snapshot.nodes, patch.nodes, side) : snapshot.nodes,
        connections: patch.connections ? applyEntityPatch(snapshot.connections, patch.connections, side) : snapshot.connections,
        chatSessions: patch.chatSessions ? applyEntityPatch(snapshot.chatSessions, patch.chatSessions, side) : snapshot.chatSessions,
        activeChatId: patch.activeChatId ? patch.activeChatId[side] : snapshot.activeChatId,
        canvasAppearance: patch.canvasAppearance ? patch.canvasAppearance[side] : snapshot.canvasAppearance,
        backgroundMode: patch.backgroundMode ? patch.backgroundMode[side] : snapshot.backgroundMode,
        showImageInfo: patch.showImageInfo ? patch.showImageInfo[side] : snapshot.showImageInfo,
    };
}

function applyEntityPatch<T extends { id: string }>(current: T[], patch: EntityPatch<T>, side: "before" | "after") {
    const byId = new Map(current.map((item) => [item.id, item]));
    patch.changes.forEach((change) => {
        const value = change[side];
        if (value) byId.set(change.id, value);
        else byId.delete(change.id);
    });

    // 成员增删时按补丁记录恢复精确顺序；仅内容变化时保留当前顺序，避免无意义数组抖动。
    const order = side === "before" ? patch.beforeOrder : patch.afterOrder;
    if (!order) return current.map((item) => byId.get(item.id)).filter((item): item is T => Boolean(item));
    return order.map((id) => byId.get(id)).filter((item): item is T => Boolean(item));
}
