import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronRight, Crosshair, ListTree, Pencil, SearchX } from "lucide-react";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

import { buildCanvasNodeOutline, canvasOutlineKind, UNGROUPED_OUTLINE_ID, type CanvasOutlineFilter, type CanvasOutlineGroup } from "@/lib/canvas/canvas-node-outline";
import { getNodeListLabel } from "@/lib/canvas/node-registry";
import { canvasBatchStateView, canvasNodeStateView } from "@/lib/canvas/canvas-node-state-view";
import type { GenerationStateView } from "@/lib/generation-state-view";
import type { CanvasNodeData } from "@/types/canvas";

import { CanvasSideIconButton, CanvasSidePanelChips, CanvasSidePanelEmpty, CanvasSidePanelHeader, CanvasSidePanelSearch, type CanvasSideChipOption } from "./canvas-side-panel-parts";
import type { CanvasSidePanelActions } from "./canvas-side-panel-types";
import { CanvasNodeThumb } from "./canvas-side-thumb";

const GROUP_ROW_HEIGHT = 36;
const NODE_ROW_HEIGHT = 44;
const EMPTY_IDS: ReadonlySet<string> = new Set();

const KIND_OPTIONS: Array<{ value: CanvasOutlineFilter; label: string }> = [
    { value: "all", label: "全部" },
    { value: "image", label: "图片" },
    { value: "video", label: "视频" },
    { value: "audio", label: "音频" },
    { value: "text", label: "文本" },
    { value: "other", label: "其他" },
];

type OutlineRow =
    | { type: "group"; key: string; group: CanvasOutlineGroup; expanded: boolean }
    | { type: "node"; key: string; node: CanvasNodeData };

/**
 * 节点面板：画布节点的大纲。分组按背板和文件夹折叠，与画布选中双向同步。
 * 节点很多时只渲染可见的行。
 */
export function CanvasNodePanel({ nodes, selectedNodeIds, readOnly, actions, onClose }: {
    nodes: CanvasNodeData[];
    selectedNodeIds: ReadonlySet<string>;
    readOnly: boolean;
    actions: CanvasSidePanelActions;
    onClose: () => void;
}) {
    // 拖动节点时画布每帧都会更新节点，大纲跟在后面重算即可。
    const deferredNodes = useDeferredValue(nodes);
    const [query, setQuery] = useState("");
    const deferredQuery = useDeferredValue(query);
    const [kind, setKind] = useState<CanvasOutlineFilter>("all");
    const [editingId, setEditingId] = useState("");
    const scrollRef = useRef<HTMLDivElement>(null);

    const nodeById = useMemo(() => new Map(deferredNodes.map((node) => [node.id, node])), [deferredNodes]);
    const nodeStates = useMemo(() => new Map(deferredNodes.map(node => [node.id, node.metadata?.isBatchRoot && node.metadata.batchChildIds?.length ? canvasBatchStateView(node.metadata.batchChildIds.map(id => nodeById.get(id))) : canvasNodeStateView(node)])), [deferredNodes, nodeById]);
    const nodeByIdRef = useRef(nodeById);
    nodeByIdRef.current = nodeById;
    const outline = useMemo(() => buildCanvasNodeOutline(deferredNodes, { query: deferredQuery, kind }), [deferredNodes, deferredQuery, kind]);
    const filtering = Boolean(deferredQuery.trim()) || kind !== "all";

    // 换了搜索词或类型就全部展开，避免结果藏在折叠的分组里。
    const filterKey = `${deferredQuery.trim()}\u0000${kind}`;
    const [collapseState, setCollapseState] = useState<{ filterKey: string; ids: ReadonlySet<string> }>({ filterKey, ids: EMPTY_IDS });
    const collapsedIds = collapseState.filterKey === filterKey ? collapseState.ids : EMPTY_IDS;
    const setGroupCollapsed = useCallback((groupId: string, collapsed: boolean) => {
        setCollapseState((current) => {
            const ids = new Set(current.filterKey === filterKey ? current.ids : undefined);
            if (collapsed) ids.add(groupId);
            else ids.delete(groupId);
            return { filterKey, ids };
        });
    }, [filterKey]);
    const toggleGroup = useCallback((groupId: string) => setGroupCollapsed(groupId, !collapsedIds.has(groupId)), [collapsedIds, setGroupCollapsed]);

    const flat = outline.groups.length === 1 && outline.groups[0]?.id === UNGROUPED_OUTLINE_ID;
    const rows = useMemo<OutlineRow[]>(() => {
        if (flat) return outline.groups[0].nodes.map((node) => ({ type: "node", key: node.id, node }));
        const result: OutlineRow[] = [];
        for (const group of outline.groups) {
            const expanded = !collapsedIds.has(group.id);
            result.push({ type: "group", key: `group:${group.id}`, group, expanded });
            if (expanded) for (const node of group.nodes) result.push({ type: "node", key: node.id, node });
        }
        return result;
    }, [collapsedIds, flat, outline.groups]);

    const estimateSize = useCallback((index: number) => (rows[index]?.type === "group" ? GROUP_ROW_HEIGHT : NODE_ROW_HEIGHT), [rows]);
    const getItemKey = useCallback((index: number) => rows[index]?.key ?? index, [rows]);
    const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => scrollRef.current, estimateSize, getItemKey, overscan: 10 });

    // 批次子图在大纲里由批次根节点代表。
    const outlineIdFor = useCallback((nodeId: string) => {
        const rootId = nodeById.get(nodeId)?.metadata?.batchRootId;
        return rootId && nodeById.has(rootId) ? rootId : nodeId;
    }, [nodeById]);
    const selectedOutlineIds = useMemo(() => {
        if (!selectedNodeIds.size) return EMPTY_IDS;
        const ids = new Set<string>();
        for (const id of selectedNodeIds) ids.add(outlineIdFor(id));
        return ids;
    }, [outlineIdFor, selectedNodeIds]);

    // 画布上单选一个节点时滚到它；它所在的分组折叠着就先展开。只在选中变化时滚一次，不和用户的滚动抢。
    const revealTarget = selectedNodeIds.size === 1 ? outlineIdFor(selectedNodeIds.values().next().value as string) : "";
    const pendingRevealRef = useRef(revealTarget);
    useEffect(() => {
        pendingRevealRef.current = revealTarget;
    }, [revealTarget]);
    useEffect(() => {
        const targetId = pendingRevealRef.current;
        if (!targetId) return;
        const index = rows.findIndex((row) => (row.type === "node" ? row.node.id : row.group.frame?.id) === targetId);
        if (index >= 0) {
            pendingRevealRef.current = "";
            virtualizer.scrollToIndex(index, { align: "auto" });
            return;
        }
        // 刚创建的节点可能还没进入延后的节点列表，等下一轮。
        if (!nodeById.has(targetId)) return;
        const group = outline.groups.find((candidate) => candidate.nodes.some((node) => node.id === targetId));
        if (group && collapsedIds.has(group.id)) {
            setGroupCollapsed(group.id, false);
            return;
        }
        pendingRevealRef.current = "";
    }, [collapsedIds, nodeById, outline.groups, revealTarget, rows, setGroupCollapsed, virtualizer]);

    const locate = actions.locateNode;
    const startRename = useCallback((nodeId: string) => setEditingId(nodeId), []);
    const cancelRename = useCallback(() => setEditingId(""), []);
    const renameNode = actions.renameNode;
    const commitRename = useCallback((nodeId: string, value: string) => {
        setEditingId("");
        const next = value.trim();
        const node = nodeByIdRef.current.get(nodeId);
        // 清空名称不算改名，保留原来的名称。
        if (!node || !next || next === (node.title || "").trim()) return;
        renameNode(nodeId, next);
    }, [renameNode]);

    const presentKinds = KIND_OPTIONS.filter((option) => option.value !== "all" && outline.available[option.value] > 0).length;
    const chipOptions: CanvasSideChipOption<CanvasOutlineFilter>[] = KIND_OPTIONS
        .filter((option) => option.value === "all" || option.value === kind || outline.available[option.value] > 0)
        .map((option) => ({ ...option, count: option.value === "all" ? undefined : outline.counts[option.value] }));
    const hasNodes = deferredNodes.length > 0;

    return (
        <>
            <CanvasSidePanelHeader title="节点" count={outline.available.all} onClose={onClose} />
            {hasNodes ? (
                <>
                    <CanvasSidePanelSearch value={query} onChange={setQuery} label="搜索画布节点" placeholder="搜索名称、内容、提示词或标签" />
                    {presentKinds > 1 || kind !== "all" ? <CanvasSidePanelChips<CanvasOutlineFilter> label="按类型筛选节点" value={kind} onChange={setKind} options={chipOptions} /> : null}
                </>
            ) : null}
            <div ref={scrollRef} className="canvas-side-panel-body thin-scrollbar">
                {!hasNodes ? (
                    <CanvasSidePanelEmpty icon={<ListTree />} title="画布上还没有节点" description="从底部工具条添加节点，或把文件拖到画布上。" />
                ) : !rows.length ? (
                    <CanvasSidePanelEmpty icon={<SearchX />} title="没有匹配的节点" description="换个关键词或类型再试。" />
                ) : (
                    <div className={`canvas-node-outline${flat ? " is-flat" : ""}`} style={{ height: virtualizer.getTotalSize() }}>
                        {virtualizer.getVirtualItems().map((item) => {
                            const row = rows[item.index];
                            if (!row) return null;
                            return (
                                <div key={item.key} className={`canvas-node-outline-item${row.type === "group" ? " is-group" : ""}`} style={{ height: item.size, transform: `translateY(${item.start}px)` }}>
                                    {row.type === "group" ? (
                                        <OutlineGroupRow
                                            group={row.group}
                                            expanded={row.expanded}
                                            selected={Boolean(row.group.frame && selectedOutlineIds.has(row.group.frame.id))}
                                            editing={Boolean(row.group.frame && editingId === row.group.frame.id)}
                                            readOnly={readOnly}
                                            onToggle={toggleGroup}
                                            onLocate={locate}
                                            onStartRename={startRename}
                                            onCommitRename={commitRename}
                                            onCancelRename={cancelRename}
                                        />
                                    ) : (
                                        <OutlineNodeRow
                                            node={row.node}
                                            state={nodeStates.get(row.node.id)}
                                            selected={selectedOutlineIds.has(row.node.id)}
                                            editing={editingId === row.node.id}
                                            readOnly={readOnly}
                                            onLocate={locate}
                                            onStartRename={startRename}
                                            onCommitRename={commitRename}
                                            onCancelRename={cancelRename}
                                        />
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
            {hasNodes ? (
                <footer className="canvas-side-panel-footer">
                    <span>{filtering ? `找到 ${outline.total.toLocaleString("zh-CN")} 个节点` : `共 ${outline.total.toLocaleString("zh-CN")} 个节点`}</span>
                    <span>{selectedNodeIds.size ? `已选 ${selectedNodeIds.size.toLocaleString("zh-CN")} 个` : "点击节点在画布上定位"}</span>
                </footer>
            ) : null}
        </>
    );
}

type RowCallbacks = {
    readOnly: boolean;
    onLocate: (nodeId: string) => void;
    onStartRename: (nodeId: string) => void;
    onCommitRename: (nodeId: string, value: string) => void;
    onCancelRename: () => void;
};

const OutlineGroupRow = memo(function OutlineGroupRow({ group, expanded, selected, editing, readOnly, onToggle, onLocate, onStartRename, onCommitRename, onCancelRename }: RowCallbacks & {
    group: CanvasOutlineGroup;
    expanded: boolean;
    selected: boolean;
    editing: boolean;
    onToggle: (groupId: string) => void;
}) {
    const frame = group.frame;
    const toggleRef = useRef<HTMLButtonElement>(null);
    const refocus = useRefocusAfterEditing(editing, toggleRef);
    return (
        <div className={`canvas-node-outline-group-row${selected ? " is-selected" : ""}`}>
            {editing && frame ? (
                <div className="canvas-node-outline-group is-editing">
                    <ChevronRight aria-hidden />
                    <OutlineRenameInput
                        initial={frame.title || ""}
                        label={`重命名分组${group.title}`}
                        onDone={(value, viaKeyboard) => {
                            refocus.current = viaKeyboard;
                            if (value === null) onCancelRename();
                            else onCommitRename(frame.id, value);
                        }}
                    />
                </div>
            ) : (
                <button ref={toggleRef} type="button" className="canvas-node-outline-group" aria-expanded={expanded} onClick={() => onToggle(group.id)}>
                    <ChevronRight aria-hidden />
                    <span className="canvas-node-outline-group-title">{group.title}</span>
                    <span className="canvas-node-outline-group-count">{group.nodes.length.toLocaleString("zh-CN")}</span>
                </button>
            )}
            {frame && !editing ? (
                <span className="canvas-node-outline-actions">
                    {readOnly ? null : <CanvasSideIconButton label="重命名分组" icon={<Pencil />} onClick={() => onStartRename(frame.id)} />}
                    <CanvasSideIconButton label="在画布上定位分组" icon={<Crosshair />} onClick={() => onLocate(frame.id)} />
                </span>
            ) : null}
        </div>
    );
});

const OutlineNodeRow = memo(function OutlineNodeRow({ node, state, selected, editing, readOnly, onLocate, onStartRename, onCommitRename, onCancelRename }: RowCallbacks & {
    node: CanvasNodeData;
    state?: GenerationStateView | null;
    selected: boolean;
    editing: boolean;
}) {
    const title = outlineTitle(node);
    const meta = outlineMeta(node, state);
    const mainRef = useRef<HTMLButtonElement>(null);
    const refocus = useRefocusAfterEditing(editing, mainRef);
    return (
        <div className={`canvas-node-outline-row${selected ? " is-selected" : ""}`}>
            {editing ? (
                <div className="canvas-node-outline-main is-editing">
                    <CanvasNodeThumb node={node} />
                    <OutlineRenameInput
                        initial={node.title || ""}
                        label={`重命名${title}`}
                        onDone={(value, viaKeyboard) => {
                            refocus.current = viaKeyboard;
                            if (value === null) onCancelRename();
                            else onCommitRename(node.id, value);
                        }}
                    />
                </div>
            ) : (
                <button ref={mainRef} type="button" className="canvas-node-outline-main" aria-current={selected ? "true" : undefined} onClick={() => onLocate(node.id)}>
                    <CanvasNodeThumb node={node} />
                    <span className="canvas-node-outline-text">
                        <span className="canvas-node-outline-title">{title}</span>
                        <span className={`canvas-node-outline-meta${meta.tone ? ` is-${meta.tone}` : ""}`}>{meta.text}</span>
                    </span>
                </button>
            )}
            {editing ? null : (
                <span className="canvas-node-outline-actions">
                    {readOnly ? null : <CanvasSideIconButton label="重命名" icon={<Pencil />} onClick={() => onStartRename(node.id)} />}
                    <CanvasSideIconButton label="在画布上定位" icon={<Crosshair />} onClick={() => onLocate(node.id)} />
                </span>
            )}
        </div>
    );
});

/** 名称输入：回车或失焦保存，Esc 取消；输入法选词时的回车和 Esc 不处理。 */
function OutlineRenameInput({ initial, label, onDone }: { initial: string; label: string; onDone: (value: string | null, viaKeyboard: boolean) => void }) {
    const [value, setValue] = useState(initial);
    const doneRef = useRef(false);
    const finish = (next: string | null, viaKeyboard: boolean) => {
        if (doneRef.current) return;
        doneRef.current = true;
        onDone(next, viaKeyboard);
    };
    return (
        <input
            autoFocus
            className="canvas-node-outline-rename"
            value={value}
            aria-label={label}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setValue(event.target.value)}
            onBlur={() => finish(value, false)}
            onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter") {
                    event.preventDefault();
                    finish(value, true);
                } else if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    finish(null, true);
                }
            }}
        />
    );
}

/** 用键盘结束改名后把焦点还给这一行，避免焦点掉回页面开头。 */
function useRefocusAfterEditing(editing: boolean, target: { current: HTMLElement | null }) {
    const refocus = useRef(false);
    useEffect(() => {
        if (editing || !refocus.current) return;
        refocus.current = false;
        target.current?.focus();
    }, [editing, target]);
    return refocus;
}

function outlineTitle(node: CanvasNodeData) {
    return node.title?.trim() || node.metadata?.workflowTitle?.trim() || getNodeListLabel(node.type);
}

function outlineMeta(node: CanvasNodeData, view?: GenerationStateView | null): { text: string; tone?: "running" | "error" | "warning" } {
    const metadata = node.metadata;
    if (view) return { text: view.badge === view.title ? view.title : `${view.badge} · ${view.title}`, tone: view.tone === "warning" ? "warning" : view.tone === "danger" ? "error" : view.tone === "active" ? "running" : undefined };

    const details = [getNodeListLabel(node.type)];
    if (metadata?.isBatchRoot && metadata.batchChildIds?.length) details.push(`${metadata.batchChildIds.length} 张`);
    else if (metadata?.durationMs) details.push(formatDuration(metadata.durationMs));
    else if (metadata?.naturalWidth && metadata?.naturalHeight) details.push(`${metadata.naturalWidth}×${metadata.naturalHeight}`);
    else {
        const characters = textLength(node);
        if (characters) details.push(`${characters.toLocaleString("zh-CN")} 字`);
    }
    return { text: details.join(" · ") };
}

function textLength(node: CanvasNodeData) {
    if (canvasOutlineKind(node) !== "text") return 0;
    const content = node.metadata?.content;
    if (typeof content !== "string" || !content) return 0;
    return content.replace(/<[^>]*>/g, "").replace(/\s+/g, "").length;
}

function formatDuration(durationMs: number) {
    const seconds = Math.max(0, Math.round(durationMs / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
