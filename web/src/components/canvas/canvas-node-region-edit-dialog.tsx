import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Button } from "antd";
import { Redo2, RotateCcw, SquareDashed, Undo2, WandSparkles, X } from "lucide-react";

import { ModelPicker } from "@/components/model-picker";
import { Tooltip } from "@/components/ui/base/tooltip";
import { AppDialog } from "@/components/ui/product/app-modal";
import { EmptyState } from "@/components/ui/product/empty-state";
import { canvasThemes } from "@/lib/canvas-theme";
import { canvasDockStyle } from "@/lib/canvas/canvas-aceternity-style";
import { withSourceImageSize } from "@/lib/canvas/canvas-reference-image-size";
import type { CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import {
    IMAGE_REGION_COLOR,
    minRegionSide,
    missingRegionReferences,
    moveRegion,
    nextRegionIndex,
    regionFromPoints,
    regionMentionLabel,
    regionMentionToken,
    regionsWithoutInstruction,
    renderRegionThumbnail,
    restoreRegionLines,
    syncRegionPrompt,
    type ImageEditRegion,
    type PixelSize,
    type RegionPoint,
} from "@/lib/canvas/image-region-edit";
import { loadRasterImage } from "@/lib/image-raster";
import { defaultImageParamsForModel } from "@/lib/model-selection";
import { imageToDataUrl } from "@/services/image-storage";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import type { AiConfig } from "@/stores/use-config-store";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { CanvasResourceMentionTextarea } from "./canvas-resource-mention-textarea";
import "./canvas-node-region-edit-dialog.css";
import { getErrorMessage } from "@/lib/errors";

export type CanvasImageRegionEditPayload = {
    /** 用户原文，保留 @区域N，由提交方编译成模型提示词。 */
    prompt: string;
    regions: ImageEditRegion[];
    /** 区域坐标所在的原图像素尺寸。 */
    size: PixelSize;
    generationConfig?: Partial<Pick<AiConfig, "model" | "imageModel" | "size" | "quality" | "count" | "transparentBackground">>;
};

type RegionEditDialogProps = {
    image: { url: string; storageKey?: string };
    open: boolean;
    config: AiConfig;
    /** 原图像素尺寸；换模型后输出尺寸仍跟随原图比例。 */
    sourceSize?: PixelSize;
    onClose: () => void;
    onConfirm: (payload: CanvasImageRegionEditPayload) => void;
};

type DragState =
    | { kind: "create"; pointerId: number; start: RegionPoint }
    | { kind: "move"; pointerId: number; index: number; origin: RegionPoint; initial: ImageEditRegion }
    | { kind: "resize"; pointerId: number; index: number; anchor: RegionPoint };

/**
 * 撤销栈条目：要回到的区域与提示词，以及入栈那一刻的提示词。
 * 入栈后用户没再改字时整段恢复提示词；改过字时只增删区域行，保留新写的内容。
 */
type HistoryEntry = { regions: ImageEditRegion[]; prompt: string; pushedPrompt: string };

type Corner = "nw" | "ne" | "sw" | "se";
const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];

export function CanvasNodeRegionEditDialog(props: RegionEditDialogProps) {
    return props.open && props.image.url ? <RegionEditor key={`${props.image.storageKey || ""}:${props.image.url}`} {...props} /> : null;
}

/** 有引用胶囊时编辑器是 contentEditable，否则是 textarea；两种都把光标放到末尾。 */
function focusEditorEnd(container: HTMLElement | null) {
    const editable = container?.querySelector<HTMLElement>('[contenteditable="true"], textarea');
    if (!editable) return;
    editable.focus({ preventScroll: true });
    if (editable instanceof HTMLTextAreaElement) {
        editable.setSelectionRange(editable.value.length, editable.value.length);
    } else {
        const range = document.createRange();
        range.selectNodeContents(editable);
        range.collapse(false);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
    }
    editable.scrollTop = editable.scrollHeight;
}

function RegionEditor({ image, config, sourceSize, onClose, onConfirm }: RegionEditDialogProps) {
    const theme = canvasThemes[useActiveTheme()];
    const surfaceRef = useRef<HTMLDivElement>(null);
    const editorRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<DragState | null>(null);
    const dragBeforeRef = useRef<ImageEditRegion[] | null>(null);
    const thumbnailCache = useRef(new Map<string, string>());
    const [source, setSource] = useState<{ url: string; element: HTMLImageElement; size: PixelSize } | null>(null);
    const [loadError, setLoadError] = useState("");
    const [regions, setRegions] = useState<ImageEditRegion[]>([]);
    const [past, setPast] = useState<HistoryEntry[]>([]);
    const [future, setFuture] = useState<HistoryEntry[]>([]);
    const [selected, setSelected] = useState<number | null>(null);
    const [focusRequest, setFocusRequest] = useState(0);
    const [draft, setDraft] = useState<Omit<ImageEditRegion, "index"> | null>(null);
    const [dragging, setDragging] = useState(false);
    const [prompt, setPrompt] = useState("");
    const [error, setError] = useState("");
    const [settings, setSettings] = useState<AiConfig>(() => {
        const model = config.imageModel || config.model;
        return { ...config, model, imageModel: model };
    });
    const size = source?.size || null;
    const modifierLabel = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";

    useEffect(() => {
        const request = new AbortController();
        void imageToDataUrl({ url: image.url, storageKey: image.storageKey })
            .then((dataUrl) => {
                if (!dataUrl) throw new Error("图片读取失败");
                return loadRasterImage(dataUrl, request.signal).then((element) => ({ url: dataUrl, element }));
            })
            .then(({ url, element }) => {
                if (!request.signal.aborted) setSource({ url, element, size: { width: element.naturalWidth, height: element.naturalHeight } });
            })
            .catch((failure: unknown) => {
                if (!request.signal.aborted) setLoadError(getErrorMessage(failure, "图片读取失败"));
            });
        return () => request.abort();
    }, [image.storageKey, image.url]);

    // 画完新框后光标落到它那一行末尾，连续“画框 → 写要求”；等编辑器渲染出新胶囊再定位。
    useEffect(() => {
        if (!focusRequest) return;
        const frame = requestAnimationFrame(() => focusEditorEnd(editorRef.current));
        return () => cancelAnimationFrame(frame);
    }, [focusRequest]);

    // 拖动过程中不重绘缩略图，松手后按最终框位生成并缓存。
    const thumbnails = useMemo(() => {
        const result = new Map<number, string>();
        if (!source) return result;
        for (const region of regions) {
            const key = `${region.x},${region.y},${region.width},${region.height}`;
            let url = thumbnailCache.current.get(key);
            if (!url && !dragging) {
                url = renderRegionThumbnail(source.element, region);
                thumbnailCache.current.set(key, url);
            }
            if (url) result.set(region.index, url);
        }
        return result;
    }, [dragging, regions, source]);

    const orderedRegions = useMemo(() => [...regions].sort((a, b) => a.index - b.index), [regions]);
    // 区域以引用的形式交给 @ 编辑器，提示词里显示成带缩略图的胶囊。
    const mentionReferences = useMemo<CanvasResourceReference[]>(
        () =>
            orderedRegions.map((region) => ({
                id: `region-${region.index}`,
                nodeId: "",
                kind: "image",
                label: regionMentionLabel(region.index),
                title: `${regionMentionLabel(region.index)} · ${region.width}×${region.height}`,
                previewUrl: thumbnails.get(region.index),
                mentionToken: regionMentionToken(region.index),
                active: true,
            })),
        [orderedRegions, thumbnails],
    );
    const trimmedPrompt = prompt.trim();
    // 没选模型时提交会跳去设置页，框好的区域和要求都会丢，先在弹窗里拦下。
    const canSubmit = Boolean(size && regions.length && trimmedPrompt && settings.model);

    const commit = (next: ImageEditRegion[], before = regions) => {
        const nextPrompt = syncRegionPrompt(prompt, before, next);
        setPast((items) => [...items, { regions: before, prompt, pushedPrompt: nextPrompt }]);
        setFuture([]);
        setRegions(next);
        setPrompt(nextPrompt);
        setError("");
    };
    /** 回到 entry 记录的状态，并返回可以反向回来的条目。 */
    const travel = (entry: HistoryEntry): HistoryEntry => {
        const present = new Set(regions.map((region) => region.index));
        const nextPrompt =
            prompt === entry.pushedPrompt
                ? entry.prompt
                : restoreRegionLines(
                      syncRegionPrompt(prompt, regions, entry.regions),
                      entry.prompt,
                      entry.regions.filter((region) => !present.has(region.index)).map((region) => region.index),
                  );
        setRegions(entry.regions);
        setPrompt(nextPrompt);
        setSelected(null);
        setError("");
        return { regions, prompt, pushedPrompt: nextPrompt };
    };
    const undo = () => {
        const entry = past.at(-1);
        if (!entry) return;
        setPast((items) => items.slice(0, -1));
        const reverse = travel(entry);
        setFuture((items) => [...items, reverse]);
    };
    const redo = () => {
        const entry = future.at(-1);
        if (!entry) return;
        setFuture((items) => items.slice(0, -1));
        const reverse = travel(entry);
        setPast((items) => [...items, reverse]);
    };
    const removeRegion = (index: number) => {
        commit(regions.filter((region) => region.index !== index));
        if (selected === index) setSelected(null);
    };
    const clearRegions = () => {
        commit([]);
        setSelected(null);
    };

    const pointAt = (clientX: number, clientY: number): RegionPoint => {
        const rect = surfaceRef.current!.getBoundingClientRect();
        return {
            x: ((clientX - rect.left) / Math.max(1, rect.width)) * size!.width,
            y: ((clientY - rect.top) / Math.max(1, rect.height)) * size!.height,
        };
    };
    const beginDrag = (event: PointerEvent<HTMLElement>, state: DragState) => {
        if (event.button !== 0 || dragRef.current || !size) return;
        event.preventDefault();
        event.stopPropagation();
        surfaceRef.current?.setPointerCapture(event.pointerId);
        surfaceRef.current?.focus({ preventScroll: true });
        dragRef.current = state;
        dragBeforeRef.current = regions;
        setDragging(true);
    };
    const onSurfacePointerMove = (event: PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId || !size) return;
        event.preventDefault();
        const point = pointAt(event.clientX, event.clientY);
        if (drag.kind === "create") {
            setDraft(regionFromPoints(drag.start, point, size));
        } else if (drag.kind === "move") {
            const next = moveRegion(drag.initial, point.x - drag.origin.x, point.y - drag.origin.y, size);
            setRegions((current) => current.map((region) => (region.index === drag.index ? next : region)));
        } else {
            const rect = regionFromPoints(drag.anchor, point, size);
            const min = minRegionSide(size);
            if (rect.width < min || rect.height < min) return;
            setRegions((current) => current.map((region) => (region.index === drag.index ? { ...region, ...rect } : region)));
        }
    };
    const finishDrag = (event: PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId || !size) return;
        dragRef.current = null;
        if (surfaceRef.current?.hasPointerCapture(event.pointerId)) surfaceRef.current.releasePointerCapture(event.pointerId);
        const before = dragBeforeRef.current || regions;
        dragBeforeRef.current = null;
        setDragging(false);
        if (drag.kind === "create") {
            const rect = regionFromPoints(drag.start, pointAt(event.clientX, event.clientY), size);
            setDraft(null);
            const min = minRegionSide(size);
            // 小于下限视为单击空白处：取消选中，不新增区域。
            if (rect.width < min || rect.height < min) {
                setSelected(null);
                return;
            }
            const index = nextRegionIndex(regions);
            commit([...regions, { index, ...rect }], before);
            setSelected(index);
            setFocusRequest((value) => value + 1);
            return;
        }
        // 移动和缩放不改变区域集合，只记历史，不动提示词。
        if (before.some((region, position) => region !== regions[position])) {
            setPast((items) => [...items, { regions: before, prompt, pushedPrompt: prompt }]);
            setFuture([]);
        }
    };
    const onSurfaceKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const mod = event.metaKey || event.ctrlKey;
        if ((event.key === "Delete" || event.key === "Backspace") && selected !== null) {
            event.preventDefault();
            removeRegion(selected);
        } else if (mod && event.key.toLowerCase() === "z") {
            event.preventDefault();
            if (event.shiftKey) redo();
            else undo();
        } else if (event.key === "Escape" && selected !== null) {
            // 先取消选中，第二次 Esc 才关闭弹窗。
            event.preventDefault();
            event.stopPropagation();
            setSelected(null);
        }
    };

    const submit = () => {
        if (!size) return;
        if (!regions.length) return setError("请先在图片上框选至少一个区域");
        if (!settings.model) return setError("请先选择一个图片模型");
        if (!trimmedPrompt.replace(/@区域\d+/g, "").trim()) return setError("请写下修改要求，可用 @区域1 指定区域");
        const missing = missingRegionReferences(trimmedPrompt, regions);
        if (missing.length) return setError(`提示词引用了不存在的 ${missing.map((index) => regionMentionToken(index)).join("、")}`);
        // 没写要求的框会让模型自由发挥，改坏不该动的地方；要么写要求，要么删掉。
        const empty = regionsWithoutInstruction(trimmedPrompt, regions);
        if (empty.length) return setError(`请为 ${empty.map((index) => regionMentionToken(index)).join("、")} 写修改要求，或删除这个区域`);
        const { model, quality, count, transparentBackground } = settings;
        onConfirm({ prompt: trimmedPrompt, regions: orderedRegions, size, generationConfig: { model, imageModel: model, size: settings.size, quality, count, transparentBackground } });
    };

    const percentStyle = (rect: Omit<ImageEditRegion, "index">): CSSProperties =>
        size
            ? {
                  left: `${(rect.x / size.width) * 100}%`,
                  top: `${(rect.y / size.height) * 100}%`,
                  width: `${(rect.width / size.width) * 100}%`,
                  height: `${(rect.height / size.height) * 100}%`,
              }
            : {};
    const footerMessage = error || loadError;

    return (
        <AppDialog
            open
            size="full"
            title="区域标注"
            subtitle="在图上框出要改的地方，再用 @区域N 分别写修改要求"
            maskClosable={false}
            onClose={onClose}
            className="canvas-region-edit-dialog"
            bodyClassName="!p-0"
            footer={
                <>
                    {footerMessage ? (
                        <span role="alert" className="app-dialog-footer-note">
                            {footerMessage}
                        </span>
                    ) : !settings.model ? (
                        <span className="app-dialog-footer-note">请先选择一个图片模型</span>
                    ) : (
                        <span className="app-dialog-footer-note">
                            输入 @ 引用区域 · <kbd className="canvas-region-edit-kbd">{modifierLabel}</kbd> <kbd className="canvas-region-edit-kbd">Enter</kbd> 生成
                        </span>
                    )}
                    <div className="canvas-region-edit-model">
                        <ModelPicker
                            fullWidth
                            config={settings}
                            value={settings.model}
                            capability="image"
                            showConfiguredModelName
                            onChange={(model) => setSettings((current) => withSourceImageSize({ ...current, model, imageModel: model, ...defaultImageParamsForModel(current, model) }, model, sourceSize))}
                        />
                    </div>
                    <CanvasImageSettingsPopover config={settings} placement="topRight" onConfigChange={(key, value) => setSettings((current) => ({ ...current, [key]: value }))} />
                    <Button type="primary" icon={<WandSparkles className="size-4" />} disabled={!canSubmit} onClick={submit}>
                        生成
                    </Button>
                </>
            }
        >
            <div className="canvas-region-edit" style={{ "--canvas-region-mark": IMAGE_REGION_COLOR } as CSSProperties}>
                <section className="canvas-region-edit-stage" aria-label="标注画面">
                    <div className="canvas-region-edit-hint">
                        <SquareDashed className="size-3.5" aria-hidden />
                        拖动画框，可框选多处 · <kbd className="canvas-region-edit-kbd">Delete</kbd> 删除选中
                    </div>
                    <div className="canvas-region-edit-canvas">
                        {source && size ? (
                            <div className="canvas-region-edit-frame">
                                <img src={source.url} alt="待标注图片" draggable={false} />
                                <div
                                    ref={surfaceRef}
                                    role="application"
                                    tabIndex={0}
                                    aria-label="在图片上拖动框选需要修改的区域，可框选多个"
                                    className="canvas-region-edit-surface"
                                    onPointerDown={(event) => {
                                        if (event.target !== event.currentTarget) return;
                                        setSelected(null);
                                        beginDrag(event, { kind: "create", pointerId: event.pointerId, start: pointAt(event.clientX, event.clientY) });
                                    }}
                                    onPointerMove={onSurfacePointerMove}
                                    onPointerUp={finishDrag}
                                    onPointerCancel={finishDrag}
                                    onKeyDown={onSurfaceKeyDown}
                                >
                                    {regions.map((region) => {
                                        const active = region.index === selected;
                                        return (
                                            <div
                                                key={region.index}
                                                className={`canvas-region-edit-box${active ? " is-active" : ""}`}
                                                style={percentStyle(region)}
                                                onPointerDown={(event) => {
                                                    setSelected(region.index);
                                                    beginDrag(event, { kind: "move", pointerId: event.pointerId, index: region.index, origin: pointAt(event.clientX, event.clientY), initial: region });
                                                }}
                                            >
                                                <span className="canvas-region-edit-badge">{region.index}</span>
                                                {active ? (
                                                    <>
                                                        <button type="button" aria-label={`删除${regionMentionLabel(region.index)}`} className="canvas-region-edit-box-delete" onPointerDown={(event) => event.stopPropagation()} onClick={() => removeRegion(region.index)}>
                                                            <X className="size-3.5" strokeWidth={2.2} />
                                                        </button>
                                                        {CORNERS.map((corner) => (
                                                            <span
                                                                key={corner}
                                                                aria-hidden
                                                                data-corner={corner}
                                                                className="canvas-region-edit-handle"
                                                                onPointerDown={(event) => {
                                                                    const anchor = {
                                                                        x: corner === "nw" || corner === "sw" ? region.x + region.width : region.x,
                                                                        y: corner === "nw" || corner === "ne" ? region.y + region.height : region.y,
                                                                    };
                                                                    beginDrag(event, { kind: "resize", pointerId: event.pointerId, index: region.index, anchor });
                                                                }}
                                                            />
                                                        ))}
                                                    </>
                                                ) : null}
                                            </div>
                                        );
                                    })}
                                    {draft ? <div className="canvas-region-edit-box is-draft" style={percentStyle(draft)} /> : null}
                                </div>
                            </div>
                        ) : (
                            <p className="canvas-region-edit-loading">{loadError || "正在读取图片…"}</p>
                        )}
                    </div>
                    {/* 与节点工具条同一套 Dock 外观，画布上和弹窗里的工具按钮一致。 */}
                    <div className="canvas-region-edit-dock" role="toolbar" aria-label="区域标注工具" style={{ ...canvasDockStyle(theme, theme.node.text), border: 0 }}>
                        <span className="aceternity-dock-command is-active canvas-region-edit-mode">
                            <SquareDashed className="size-3.5" aria-hidden />
                            框选
                        </span>
                        <span aria-hidden className="aceternity-dock-separator canvas-region-edit-dock-separator" />
                        <DockButton label="撤销" shortcut={`${modifierLabel}+Z`} disabled={!past.length} onClick={undo}>
                            <Undo2 />
                        </DockButton>
                        <DockButton label="重做" shortcut={`${modifierLabel}+Shift+Z`} disabled={!future.length} onClick={redo}>
                            <Redo2 />
                        </DockButton>
                        <DockButton label="清空全部区域" disabled={!regions.length} onClick={clearRegions}>
                            <RotateCcw />
                        </DockButton>
                        <span aria-hidden className="aceternity-dock-separator canvas-region-edit-dock-separator" />
                        <span className="canvas-region-edit-count" aria-live="polite">
                            已标记 <strong>{regions.length}</strong> 处
                        </span>
                    </div>
                </section>

                <aside className="canvas-region-edit-panel" data-canvas-wheel-scroll>
                    <div className="canvas-region-edit-label">
                        区域{regions.length ? <span className="canvas-region-edit-label-count">{regions.length}</span> : null}
                    </div>
                    {orderedRegions.length ? (
                        <div className="canvas-region-edit-tiles">
                            {orderedRegions.map((region) => {
                                const label = regionMentionLabel(region.index);
                                const thumbnail = thumbnails.get(region.index);
                                return (
                                    <div key={region.index} className="canvas-region-edit-tile">
                                        <button type="button" className="canvas-region-edit-tile-select" aria-pressed={region.index === selected} aria-label={`选中${label}`} onClick={() => setSelected(region.index)}>
                                            {thumbnail ? <img src={thumbnail} alt="" draggable={false} /> : null}
                                            <span className="canvas-region-edit-tile-badge">{region.index}</span>
                                        </button>
                                        <span className="canvas-region-edit-tile-name">{label}</span>
                                        <button type="button" className="canvas-region-edit-tile-remove" aria-label={`删除${label}`} onClick={() => removeRegion(region.index)}>
                                            <X className="size-3" strokeWidth={2.2} />
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <EmptyState className="canvas-region-edit-empty" size="compact" icon={SquareDashed} title="还没有区域" description="在左侧图片上拖动画框，每个框自动编号，并在修改要求里加一行引用。" />
                    )}

                    <div className="canvas-region-edit-label">修改要求</div>
                    <div ref={editorRef} className="canvas-region-edit-editor">
                        <CanvasResourceMentionTextarea
                            value={prompt}
                            references={mentionReferences}
                            referenceSectionLabel="图片区域"
                            mentionSearchPlaceholder="搜索区域"
                            mentionEmptyText="还没有区域，先在图片上画框"
                            mentionMenuWidth={280}
                            sendOnEnter={false}
                            onSubmit={submit}
                            onChange={(value) => {
                                setPrompt(value);
                                setError("");
                            }}
                            containerClassName="canvas-region-edit-editor-input"
                            className="thin-scrollbar h-full w-full resize-none border-none bg-transparent px-3 py-2.5 text-[var(--fs-body)] leading-7 !outline-none !ring-0 !shadow-none placeholder:text-current placeholder:opacity-40"
                            style={{ color: "var(--user-ink)", outline: "none", boxShadow: "none" }}
                            placeholder={regions.length ? "在区域后写修改要求，例如：@区域1 换成一艘渔船" : "先在左侧图片上框选区域"}
                            aria-label="区域修改要求，可输入 @ 引用区域"
                        />
                    </div>
                </aside>
            </div>
        </AppDialog>
    );
}

function DockButton({ label, shortcut, disabled, onClick, children }: { label: string; shortcut?: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
    return (
        <Tooltip title={shortcut ? `${label}（${shortcut}）` : label}>
            <button type="button" className="aceternity-dock-command canvas-region-edit-dock-button" aria-label={label} disabled={disabled} onClick={onClick}>
                <span className="grid size-4 place-items-center">{children}</span>
            </button>
        </Tooltip>
    );
}
