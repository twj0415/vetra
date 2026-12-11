import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Tooltip } from "antd";
import { ArrowLeft, ArrowUpRight, BookOpenText, ChevronDown, ChevronUp, GripVertical, Images, LoaderCircle, LocateFixed, Palette, Plus, Settings2, X } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";

import { buildProjectAssetEntries } from "@/components/canvas/canvas-project-asset-modal";
import { QUERY_KEYS } from "@/constants/query-keys";
import { STORAGE_KEY_PREFIXES } from "@/constants/storage-keys";
import { resolveProjectCanvasStyle } from "@/components/canvas/canvas-style-picker-modal";
import { getProject, getProjectUnit, type ProjectDetail, type ProjectUnit } from "@/services/api/projects";
import { useAssetStore } from "@/stores/use-asset-store";

import { CanvasSideIconButton, CanvasSidePanelEmpty, CanvasSidePanelHeader, CanvasSidePanelSearch } from "./canvas-side-panel-parts";

export const CANVAS_PROJECT_CHAPTER_DND_TYPE = "application/x-infinite-canvas-project-chapter";
export type CanvasProjectChapterPayload = Pick<ProjectUnit, "id" | "title" | "position"> & { projectId: string; sourceText?: string };

const CHAPTER_ROW_HEIGHT = 36;

type CanvasProjectPanelProps = {
    projectId: string;
    detail?: ProjectDetail;
    readOnly: boolean;
    onAddChapter: (chapter: CanvasProjectChapterPayload) => void | Promise<void>;
    onLocateStyle: () => void;
    onOpenAssets: () => void;
    onClose: () => void;
};

/** 项目面板：关联短剧项目的画布才有。画风、章节（可拖到画布）和项目资产入口。 */
export function CanvasProjectPanel({ projectId, detail, readOnly, onAddChapter, onLocateStyle, onOpenAssets, onClose }: CanvasProjectPanelProps) {
    const [query, setQuery] = useState("");
    const [previewId, setPreviewId] = useState("");
    const [lastViewedId, setLastViewedId] = useState("");
    const [addingId, setAddingId] = useState("");
    const [pendingScrollId, setPendingScrollId] = useState("");
    const scrollRef = useRef<HTMLDivElement>(null);
    const deferredQuery = useDeferredValue(query.trim().toLocaleLowerCase("zh-CN"));
    const storeAssets = useAssetStore((state) => state.assets);
    const projectQuery = useQuery({ queryKey: QUERY_KEYS.project(projectId), queryFn: () => getProject(projectId), enabled: Boolean(projectId) && !detail });
    const projectDetail = detail || projectQuery.data;
    const style = resolveProjectCanvasStyle(projectDetail?.project.stylePresetId, projectDetail?.project.styleProfileJson);
    // 与资产面板同一来源，数量才对得上。
    const assetCount = useMemo(() => (projectDetail ? buildProjectAssetEntries(projectDetail, storeAssets).length : 0), [projectDetail, storeAssets]);
    const orderedUnits = useMemo(() => projectDetail?.units.slice().sort((left, right) => left.position - right.position) || [], [projectDetail?.units]);
    const visibleUnits = useMemo(() => {
        if (!deferredQuery) return orderedUnits.map((unit, index) => ({ unit, index }));
        const numericQuery = /^\d+$/.test(deferredQuery) ? deferredQuery.replace(/^0+/, "") || "0" : "";
        return orderedUnits.reduce<Array<{ unit: ProjectUnit; index: number }>>((result, unit, index) => {
            const matchesNumber = numericQuery && String(index + 1).startsWith(numericQuery);
            const matchesTitle = unit.title.toLocaleLowerCase("zh-CN").includes(deferredQuery);
            if (matchesNumber || matchesTitle) result.push({ unit, index });
            return result;
        }, []);
    }, [deferredQuery, orderedUnits]);
    const previewIndex = orderedUnits.findIndex((unit) => unit.id === previewId);
    const previewUnit = previewIndex >= 0 ? orderedUnits[previewIndex] : undefined;
    const previewQuery = useQuery({
        queryKey: QUERY_KEYS.projectUnit(projectId, previewId),
        queryFn: () => getProjectUnit(projectId, previewId),
        enabled: Boolean(projectId && previewId),
    });
    const chapterVirtualizer = useVirtualizer({
        count: visibleUnits.length,
        getScrollElement: () => scrollRef.current,
        estimateSize: () => CHAPTER_ROW_HEIGHT,
        getItemKey: (index) => visibleUnits[index]?.unit.id || index,
        initialOffset: () => readStoredScroll(`${STORAGE_KEY_PREFIXES.projectChapters}${projectId}`),
        onChange: (instance, scrolling) => {
            if (!scrolling && instance.scrollOffset !== null) sessionStorage.setItem(`${STORAGE_KEY_PREFIXES.projectChapters}${projectId}`, String(instance.scrollOffset));
        },
        overscan: 12,
    });

    useEffect(() => {
        if (!pendingScrollId || previewId) return;
        const index = visibleUnits.findIndex(({ unit }) => unit.id === pendingScrollId);
        setPendingScrollId("");
        if (index >= 0) chapterVirtualizer.scrollToIndex(index, { align: "auto" });
    }, [chapterVirtualizer, pendingScrollId, previewId, visibleUnits]);

    const openPreview = (unitId: string) => {
        setPreviewId(unitId);
        setLastViewedId(unitId);
    };
    const closePreview = () => {
        setPendingScrollId(previewId);
        setPreviewId("");
        // 回到列表后焦点留在列表里，Esc 再按一次才关闭面板。
        window.requestAnimationFrame(() => scrollRef.current?.focus({ preventScroll: true }));
    };
    const insertChapter = async (unit: ProjectUnit, sourceText?: string) => {
        if (addingId || readOnly) return;
        setAddingId(unit.id);
        try {
            await onAddChapter({ id: unit.id, projectId, title: unit.title, position: unit.position, sourceText });
        } finally {
            setAddingId("");
        }
    };

    if (previewUnit) {
        return (
            <ChapterPreview
                projectId={projectId}
                unit={previewQuery.data?.unit || previewUnit}
                chapterNumber={previewIndex + 1}
                chapterTotal={orderedUnits.length}
                loading={previewQuery.isLoading}
                loadError={previewQuery.isError}
                adding={addingId === previewUnit.id}
                readOnly={readOnly}
                onAdd={() => insertChapter(previewUnit, previewQuery.data?.unit.sourceText)}
                onStep={(delta) => {
                    const next = orderedUnits[previewIndex + delta];
                    if (next) openPreview(next.id);
                }}
                onBack={closePreview}
                onClose={onClose}
            />
        );
    }

    const digits = Math.max(2, String(orderedUnits.length).length);
    return (
        <div className="canvas-project-panel">
            <CanvasSidePanelHeader
                title="作品"
                meta={projectDetail?.project.name || (projectQuery.isLoading ? "正在读取…" : undefined)}
                onClose={onClose}
                actions={(
                    <Link to={`/projects/${projectId}/canvases`} className="canvas-side-text-button is-quiet">
                        打开作品<ArrowUpRight />
                    </Link>
                )}
            />

            <section className="canvas-project-panel-style" aria-label="作品画风">
                <div className="canvas-side-section">
                    <Palette aria-hidden />
                    作品画风
                    <Tooltip title="编辑作品画风">
                        <Link to={`/projects/${projectId}/settings`} className="canvas-side-icon-button canvas-side-section-action" aria-label="编辑作品画风">
                            <Settings2 />
                        </Link>
                    </Tooltip>
                </div>
                <Tooltip title={style ? "定位画布中的作品画风节点" : undefined}>
                    <button type="button" className="canvas-project-style-button" disabled={!style} onClick={onLocateStyle}>
                        <span className="canvas-project-style-thumb" aria-hidden>
                            {style ? <img src={style.imageUrl} alt="" width={48} height={32} /> : <Palette />}
                        </span>
                        <span className="canvas-project-style-text">
                            <span className="canvas-project-style-title">{style?.title || "尚未设置画风"}</span>
                            <span className="canvas-project-style-meta">{style ? "随作品设置自动同步" : "前往作品设置选择"}</span>
                        </span>
                        {style ? <LocateFixed aria-hidden /> : null}
                    </button>
                </Tooltip>
            </section>

            <div className="canvas-side-section canvas-project-chapters-heading">
                <BookOpenText aria-hidden />
                剧情章节 · {orderedUnits.length.toLocaleString("zh-CN")}
                {deferredQuery ? <span className="canvas-side-section-extra">找到 {visibleUnits.length.toLocaleString("zh-CN")} 章</span> : null}
            </div>
            {orderedUnits.length ? (
                <CanvasSidePanelSearch
                    value={query}
                    onChange={setQuery}
                    label="搜索作品章节"
                    placeholder="搜索标题或输入章节序号"
                    onEnter={() => {
                        const first = visibleUnits[0];
                        if (first) openPreview(first.unit.id);
                    }}
                />
            ) : null}
            <div ref={scrollRef} tabIndex={-1} className="canvas-side-panel-body thin-scrollbar canvas-project-chapter-scroll" aria-label="作品章节列表">
                {!projectDetail ? (
                    <CanvasSidePanelEmpty icon={<LoaderCircle className="animate-spin motion-reduce:animate-none" />} title={projectQuery.isError ? "作品读取失败" : "正在读取作品…"} />
                ) : !orderedUnits.length ? (
                    <CanvasSidePanelEmpty icon={<BookOpenText />} title="作品还没有章节" description="在作品里导入或新建章节后，可以拖到画布上拆分镜头。" />
                ) : !visibleUnits.length ? (
                    <p className="canvas-side-section canvas-side-section-extra" role="status">没有匹配的章节</p>
                ) : (
                    <div className="canvas-project-chapter-list" style={{ height: chapterVirtualizer.getTotalSize() }}>
                        {chapterVirtualizer.getVirtualItems().map((virtualItem) => {
                            const item = visibleUnits[virtualItem.index];
                            if (!item) return null;
                            const { unit, index } = item;
                            return (
                                <div key={unit.id} className="canvas-project-chapter-item" style={{ height: virtualItem.size, transform: `translateY(${virtualItem.start}px)` }}>
                                    <div
                                        draggable={!readOnly}
                                        onDragStart={readOnly ? undefined : (event) => {
                                            const payload: CanvasProjectChapterPayload = { id: unit.id, projectId, title: unit.title, position: unit.position };
                                            event.dataTransfer.setData(CANVAS_PROJECT_CHAPTER_DND_TYPE, JSON.stringify(payload));
                                            event.dataTransfer.effectAllowed = "copy";
                                        }}
                                        className={`canvas-project-chapter-row${unit.id === lastViewedId ? " is-active" : ""}`}
                                    >
                                        {readOnly ? null : <GripVertical aria-hidden />}
                                        <button type="button" className="canvas-project-chapter-open" aria-label={`预览第 ${index + 1} 章 ${unit.title}`} onClick={() => openPreview(unit.id)}>
                                            <span className="canvas-project-chapter-index">{String(index + 1).padStart(digits, "0")}</span>
                                            <span className="canvas-project-chapter-title">{unit.title}</span>
                                        </button>
                                        {readOnly ? null : (
                                            <CanvasSideIconButton
                                                label="添加到画布中央"
                                                icon={addingId === unit.id ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <Plus />}
                                                disabled={Boolean(addingId)}
                                                onClick={() => void insertChapter(unit)}
                                            />
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            <footer className="canvas-side-panel-footer canvas-project-panel-footer">
                <button type="button" className="canvas-project-assets-button" onClick={onOpenAssets}>
                    <Images aria-hidden />
                    <span>{readOnly ? "查看作品资产" : "引用作品资产"}</span>
                    <b>{assetCount.toLocaleString("zh-CN")}</b>
                </button>
            </footer>
        </div>
    );
}

function ChapterPreview({
    projectId,
    unit,
    chapterNumber,
    chapterTotal,
    loading,
    loadError,
    adding,
    readOnly,
    onAdd,
    onStep,
    onBack,
    onClose,
}: {
    projectId: string;
    unit: ProjectUnit;
    chapterNumber: number;
    chapterTotal: number;
    loading: boolean;
    loadError: boolean;
    adding: boolean;
    readOnly: boolean;
    onAdd: () => void | Promise<void>;
    onStep: (delta: number) => void;
    onBack: () => void;
    onClose: () => void;
}) {
    const rootRef = useRef<HTMLDivElement>(null);
    const text = useMemo(() => htmlToPlainText(unit.sourceText), [unit.sourceText]);
    useEffect(() => {
        rootRef.current?.focus({ preventScroll: true });
    }, [unit.id]);
    return (
        <div
            ref={rootRef}
            tabIndex={-1}
            className="canvas-project-panel canvas-project-chapter-preview"
            aria-label={`第 ${chapterNumber} 章预览`}
            onKeyDown={(event) => {
                if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.stopPropagation();
                onBack();
            }}
        >
            <header className="canvas-side-panel-header canvas-project-chapter-header">
                <CanvasSideIconButton label="返回章节列表" icon={<ArrowLeft />} onClick={onBack} />
                <h2 className="canvas-side-panel-title" id="canvas-side-panel-title">
                    <span className="canvas-side-panel-meta">第 {chapterNumber.toLocaleString("zh-CN")} 章</span>
                    <span className="canvas-project-chapter-heading" title={unit.title}>{unit.title}</span>
                </h2>
                <CanvasSideIconButton label="上一章" icon={<ChevronUp />} disabled={chapterNumber <= 1} onClick={() => onStep(-1)} />
                <CanvasSideIconButton label="下一章" icon={<ChevronDown />} disabled={chapterNumber >= chapterTotal} onClick={() => onStep(1)} />
                <CanvasSideIconButton label="关闭作品面板" icon={<X />} onClick={onClose} />
            </header>
            <div className="canvas-side-panel-body thin-scrollbar">
                <p className="canvas-project-chapter-text">{loading ? "正在读取本章正文…" : loadError ? "正文读取失败，请稍后重试" : text || "本章还没有正文"}</p>
                {!loading && !loadError ? <div className="canvas-project-chapter-count">{text.length.toLocaleString("zh-CN")} 字</div> : null}
            </div>
            <footer className="canvas-side-panel-footer canvas-project-panel-footer">
                {readOnly ? <span /> : (
                    <button type="button" className="canvas-side-text-button" disabled={adding || loading} onClick={() => void onAdd()}>
                        {adding ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <Plus />}添加到画布
                    </button>
                )}
                <Link to={`/projects/${projectId}/chapters/${unit.id}`} className="canvas-side-text-button is-quiet">
                    打开编辑器<ArrowUpRight />
                </Link>
            </footer>
        </div>
    );
}

function htmlToPlainText(value: string) {
    if (!value) return "";
    const documentNode = new DOMParser().parseFromString(value, "text/html");
    return (documentNode.body.textContent || "").replace(/\u00a0/g, " ").trim();
}

function readStoredScroll(key: string) {
    const value = Number(sessionStorage.getItem(key) || 0);
    return Number.isFinite(value) && value > 0 ? value : 0;
}
