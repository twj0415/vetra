import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Button, Popconfirm } from "antd";
import { Check, Copy, Film, ImageOff, LoaderCircle, Maximize2, Music, SquareArrowOutUpRight, Trash2 } from "lucide-react";

import { CachedResourceImage } from "@/components/cached-resource-image";
import { CanvasImagePreview } from "@/components/canvas/canvas-image-preview";
import { Kbd } from "@/components/ui/base/kbd";
import { SegmentedControl } from "@/components/ui/base/segmented-control";
import { Tooltip } from "@/components/ui/base/tooltip";
import { AppDialog } from "@/components/ui/product/app-modal";
import { useCopyText } from "@/hooks/use-copy-text";
import { formatBytes } from "@/lib/image-utils";
import { currentMediaVersion, listMediaVersions, MEDIA_VERSION_BLOCK_REASON, MEDIA_VERSION_LIMIT, mediaVersionBlock } from "@/lib/canvas/canvas-media-versions";
import { resolveMediaUrl } from "@/services/file-storage";
import { resolveImageUrl } from "@/services/image-storage";
import { CanvasNodeType, type CanvasMediaVersion, type CanvasNodeData } from "@/types/canvas";
import "./canvas-media-version-modal.css";

type CanvasMediaVersionModalProps = {
    node: CanvasNodeData | null;
    onClose: () => void;
    onAdopt: (nodeId: string, versionId: string) => Promise<boolean>;
    onDelete: (nodeId: string, versionId: string) => boolean;
    onExtract: (nodeId: string, versionId: string) => Promise<boolean>;
};

type ViewMode = "single" | "compare";

/** 媒体版本历史：缩略图悬停即预览，选中后再切换，避免误改节点。 */
export function CanvasMediaVersionModal(props: CanvasMediaVersionModalProps) {
    // 换节点时重置选中项与对比模式。
    return props.node ? <MediaVersionPanel key={props.node.id} {...props} node={props.node} /> : null;
}

function MediaVersionPanel({ node, onClose, onAdopt, onDelete, onExtract }: CanvasMediaVersionModalProps & { node: CanvasNodeData }) {
    const versions = useMemo(() => listMediaVersions(node), [node]);
    const current = useMemo(() => currentMediaVersion(node), [node]);
    const [selectedId, setSelectedId] = useState(() => current?.id || versions[versions.length - 1]?.id || "");
    const [hoverId, setHoverId] = useState<string | null>(null);
    const [viewMode, setViewMode] = useState<ViewMode>("single");
    const [busy, setBusy] = useState<"adopt" | "extract" | null>(null);
    const [enlarged, setEnlarged] = useState<{ src: string; number: number } | null>(null);
    const rootRef = useRef<HTMLDivElement>(null);
    const stripRef = useRef<HTMLDivElement>(null);

    // 选中的版本被删除后回到当前版本。
    const selected = versions.find((version) => version.id === selectedId) || current || versions[versions.length - 1];
    const previewed = versions.find((version) => version.id === hoverId) || selected;
    const isImage = node.type === CanvasNodeType.Image;
    const block = mediaVersionBlock(node);
    const selectedIsCurrent = Boolean(selected && selected.id === current?.id);
    const canCompare = isImage && Boolean(current) && !selectedIsCurrent;
    const comparing = viewMode === "compare" && canCompare && previewed?.id !== current?.id;

    useEffect(() => {
        const frame = requestAnimationFrame(() => rootRef.current?.focus({ preventScroll: true }));
        return () => cancelAnimationFrame(frame);
    }, []);

    useEffect(() => {
        if (!selected) return;
        stripRef.current?.querySelector<HTMLElement>(`[data-version-id="${selected.id}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }, [selected]);

    const adopt = useCallback(async (version: CanvasMediaVersion | undefined) => {
        if (!version || version.id === current?.id || block || busy) return;
        setBusy("adopt");
        try {
            if (await onAdopt(node.id, version.id)) onClose();
        } finally {
            setBusy(null);
        }
    }, [block, busy, current?.id, node.id, onAdopt, onClose]);

    const extract = async () => {
        if (!selected || busy) return;
        setBusy("extract");
        try {
            if (await onExtract(node.id, selected.id)) onClose();
        } finally {
            setBusy(null);
        }
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const target = event.target as HTMLElement;
        if (target.closest("input, textarea, [role='slider']")) return;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            const index = versions.findIndex((version) => version.id === selected?.id);
            const next = versions[Math.min(versions.length - 1, Math.max(0, index + (event.key === "ArrowRight" ? 1 : -1)))];
            if (!next) return;
            setHoverId(null);
            setSelectedId(next.id);
            // 焦点在缩略图上时跟着移动，屏幕阅读器能读到新选中的版本。
            if (target.closest("[role='option']")) stripRef.current?.querySelector<HTMLElement>(`[data-version-id="${next.id}"]`)?.focus({ preventScroll: true });
            return;
        }
        if (event.key === "Enter" && !target.closest("button:not([role='option'])")) {
            event.preventDefault();
            void adopt(selected);
        }
    };

    const footer = selected ? (
        // 画布快捷键在捕获阶段监听 window，带 data-canvas-no-zoom 的区域里 Delete 等按键不会作用到画布节点。
        <div data-canvas-no-zoom className="canvas-media-version-footer">
            <div className="canvas-media-version-footer-group">
                <Button type="text" size="small" icon={<SquareArrowOutUpRight className="size-3.5" />} loading={busy === "extract"} disabled={Boolean(busy)} onClick={() => void extract()}>
                    另存为节点
                </Button>
                <Popconfirm
                    title={`删除 V${selected.number}？`}
                    description="只从历史里移除，可以撤销。"
                    okText="删除"
                    okButtonProps={{ danger: true }}
                    cancelText="取消"
                    disabled={selectedIsCurrent || Boolean(block) || Boolean(busy)}
                    onConfirm={() => {
                        if (onDelete(node.id, selected.id)) setSelectedId(current?.id || "");
                    }}
                >
                    {/* Popconfirm 需要能接收点击的 DOM 子节点；禁用原因用原生 title 提示，底栏说明里也会写明。 */}
                    <span className="inline-flex" title={selectedIsCurrent ? "当前显示的版本不能删除" : block ? MEDIA_VERSION_BLOCK_REASON[block] : undefined}>
                        <Button type="text" size="small" danger icon={<Trash2 className="size-3.5" />} disabled={selectedIsCurrent || Boolean(block) || Boolean(busy)}>
                            删除版本
                        </Button>
                    </span>
                </Popconfirm>
            </div>
            <span className="app-dialog-footer-note canvas-media-version-footer-note">{block ? MEDIA_VERSION_BLOCK_REASON[block] : `最多保留 ${MEDIA_VERSION_LIMIT} 个版本；切换只替换媒体，提示词和参数不变`}</span>
            <Button disabled={Boolean(busy)} onClick={onClose}>取消</Button>
            <Button type="primary" loading={busy === "adopt"} disabled={selectedIsCurrent || Boolean(block) || busy === "extract"} onClick={() => void adopt(selected)}>
                {selectedIsCurrent ? "当前版本" : `切换到 V${selected.number}`}
            </Button>
        </div>
    ) : (
        <Button onClick={onClose}>关闭</Button>
    );

    const dialog = (
        <AppDialog
            open
            size="wide"
            title="版本历史"
            subtitle={node.title}
            busy={Boolean(busy)}
            keyboard={!enlarged}
            onClose={onClose}
            className="canvas-media-version-dialog"
            bodyClassName="!p-0"
            extra={
                isImage && versions.length ? (
                    <div data-canvas-no-zoom>
                        <Tooltip title={canCompare ? "" : "选中一个非当前版本后可以对比"}>
                            <span className="inline-flex">
                                <SegmentedControl<ViewMode>
                                    size="sm"
                                    ariaLabel="预览方式"
                                    value={canCompare ? viewMode : "single"}
                                    disabled={!canCompare}
                                    onChange={setViewMode}
                                    options={[
                                        { value: "single", label: "单张" },
                                        { value: "compare", label: "对比当前" },
                                    ]}
                                />
                            </span>
                        </Tooltip>
                    </div>
                ) : null
            }
            footer={footer}
        >
            {selected && previewed ? (
                <div ref={rootRef} tabIndex={-1} data-canvas-no-zoom className="canvas-media-version" onKeyDown={handleKeyDown}>
                    <div className="canvas-media-version-main">
                        <VersionStage node={node} version={previewed} current={current} comparing={comparing} onEnlarge={(src) => setEnlarged({ src, number: previewed.number })} />
                        <VersionDetails node={node} version={previewed} current={current} />
                    </div>
                    <section className="canvas-media-version-strip-section" aria-label="全部版本">
                        <div className="canvas-media-version-strip-head">
                            <span className="canvas-media-version-strip-title">
                                全部版本 <span>{versions.length}</span>
                            </span>
                            <span className="canvas-media-version-keys">
                                悬停预览 · <Kbd>←</Kbd>
                                <Kbd>→</Kbd> 浏览 · <Kbd>Enter</Kbd> 切换
                            </span>
                        </div>
                        <div ref={stripRef} role="listbox" aria-label="版本列表" aria-orientation="horizontal" className="canvas-media-version-strip thin-scrollbar" data-canvas-wheel-scroll onPointerLeave={() => setHoverId(null)}>
                            {versions.map((version) => (
                                <VersionThumb
                                    key={version.id}
                                    node={node}
                                    version={version}
                                    selected={version.id === selected.id}
                                    current={version.id === current?.id}
                                    onHover={() => setHoverId(version.id)}
                                    onSelect={() => {
                                        setHoverId(null);
                                        setSelectedId(version.id);
                                    }}
                                    onAdopt={() => void adopt(version)}
                                />
                            ))}
                            {node.metadata?.status === "loading" ? <PendingThumb progress={node.metadata.taskProgress} number={(versions[versions.length - 1]?.number || 0) + 1} /> : null}
                        </div>
                    </section>
                </div>
            ) : (
                <div className="canvas-media-version-empty">
                    <ImageOff className="size-6" aria-hidden />
                    <p>这个节点还没有历史版本</p>
                </div>
            )}
        </AppDialog>
    );

    return (
        <>
            {dialog}
            {enlarged ? <CanvasImagePreview src={enlarged.src} alt={`V${enlarged.number}`} onClose={() => setEnlarged(null)} /> : null}
        </>
    );
}

function VersionStage({ node, version, current, comparing, onEnlarge }: { node: CanvasNodeData; version: CanvasMediaVersion; current?: CanvasMediaVersion; comparing: boolean; onEnlarge: (src: string) => void }) {
    const isCurrent = version.id === current?.id;
    return (
        <div className="canvas-media-version-stage">
            {comparing && current ? (
                <CompareStage node={node} version={version} current={current} />
            ) : (
                <>
                    <StageMedia key={version.id} node={node} version={version} onEnlarge={onEnlarge} />
                    <StageBadge className="is-top-left">
                        {isCurrent ? <Check className="size-3" aria-hidden /> : null}V{version.number}
                        {isCurrent ? " · 当前" : " · 预览"}
                    </StageBadge>
                </>
            )}
        </div>
    );
}

function StageMedia({ node, version, onEnlarge }: { node: CanvasNodeData; version: CanvasMediaVersion; onEnlarge?: (src: string) => void }) {
    if (node.type === CanvasNodeType.Video) return <StageVideo version={version} />;
    if (node.type === CanvasNodeType.Audio) return <StageAudio version={version} />;
    return <StageImage key={version.id} version={version} onEnlarge={onEnlarge} />;
}

function StageImage({ version, onEnlarge }: { version: CanvasMediaVersion; onEnlarge?: (src: string) => void }) {
    const [loadedSrc, setLoadedSrc] = useState("");
    return (
        <>
            <CachedResourceImage
                storageKey={version.media.storageKey}
                src={version.media.content || version.media.previewContent}
                eager
                alt={`V${version.number}`}
                draggable={false}
                className="canvas-media-version-stage-image"
                onLoad={onEnlarge ? (event) => setLoadedSrc(event.currentTarget.currentSrc) : undefined}
                onError={onEnlarge ? () => setLoadedSrc("") : undefined}
                fallback={<MediaUnavailable />}
                loadingFallback={<StageLoading />}
            />
            {onEnlarge && loadedSrc ? (
                <button type="button" className="canvas-media-version-enlarge" aria-label={`放大查看 V${version.number}`} onClick={() => onEnlarge(loadedSrc)}>
                    <Maximize2 className="size-4" aria-hidden />
                </button>
            ) : null}
        </>
    );
}

function StageVideo({ version }: { version: CanvasMediaVersion }) {
    const { url, failed } = useResolvedUrl("media", version.media.storageKey, version.media.content || "");
    const poster = useResolvedUrl("image", version.media.videoPreview?.storageKey, version.media.videoPreview?.content || "").url;
    if (!url) return failed ? <MediaUnavailable /> : <StageLoading />;
    return <video key={url} src={url} poster={poster || undefined} controls playsInline preload="metadata" className="canvas-media-version-stage-video" />;
}

function StageAudio({ version }: { version: CanvasMediaVersion }) {
    const { url, failed } = useResolvedUrl("media", version.media.storageKey, version.media.content || "");
    return (
        <div className="canvas-media-version-stage-audio">
            <Music className="size-8" aria-hidden />
            {url ? <audio key={url} src={url} controls preload="metadata" /> : failed ? <MediaUnavailable /> : <StageLoading />}
        </div>
    );
}

/** 历史版本多数只存 storageKey，展示前解析成当前会话可用的地址。 */
function useResolvedUrl(kind: "image" | "media", storageKey: string | undefined, fallback: string) {
    const [state, setState] = useState<{ url: string; failed: boolean }>({ url: storageKey ? "" : fallback, failed: false });
    useEffect(() => {
        let cancelled = false;
        if (!storageKey) {
            setState({ url: fallback, failed: !fallback });
            return;
        }
        setState({ url: "", failed: false });
        const resolve = kind === "image" ? resolveImageUrl(storageKey, fallback) : resolveMediaUrl(storageKey, fallback);
        void resolve
            .then((url) => {
                if (!cancelled) setState({ url, failed: !url });
            })
            .catch(() => {
                if (!cancelled) setState({ url: fallback, failed: !fallback });
            });
        return () => {
            cancelled = true;
        };
    }, [fallback, kind, storageKey]);
    return state;
}

/** 左侧是预览版本、右侧是当前版本，拖动分隔线比较同一位置的差异。 */
function CompareStage({ node, version, current }: { node: CanvasNodeData; version: CanvasMediaVersion; current: CanvasMediaVersion }) {
    const [split, setSplit] = useState(50);
    const stageRef = useRef<HTMLDivElement>(null);
    const updateFromPointer = (event: ReactPointerEvent) => {
        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect?.width) return;
        setSplit(Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)));
    };
    return (
        <div
            ref={stageRef}
            className="canvas-media-version-compare"
            onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                updateFromPointer(event);
            }}
            onPointerMove={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) updateFromPointer(event);
            }}
        >
            <div className="canvas-media-version-compare-layer">
                <StageMedia node={node} version={current} />
            </div>
            <div className="canvas-media-version-compare-layer" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>
                <StageMedia node={node} version={version} />
            </div>
            <div
                role="slider"
                tabIndex={0}
                aria-label="对比分隔线"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(split)}
                className="canvas-media-version-compare-divider"
                style={{ left: `${split}%` }}
                onKeyDown={(event) => {
                    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                    event.preventDefault();
                    event.stopPropagation();
                    setSplit((value) => Math.min(100, Math.max(0, value + (event.key === "ArrowRight" ? 5 : -5))));
                }}
            >
                <span className="canvas-media-version-compare-handle" aria-hidden>
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M6 4 2 8l4 4M10 4l4 4-4 4" />
                    </svg>
                </span>
            </div>
            <StageBadge className="is-bottom-left">V{version.number} · 预览</StageBadge>
            <StageBadge className="is-bottom-right">
                <Check className="size-3" aria-hidden />V{current.number} · 当前
            </StageBadge>
        </div>
    );
}

function StageBadge({ className, children }: { className: string; children: ReactNode }) {
    return <span className={`canvas-media-version-badge ${className}`}>{children}</span>;
}

function StageLoading() {
    return <LoaderCircle className="canvas-media-version-spinner" aria-label="正在读取" />;
}

function MediaUnavailable() {
    return (
        <span className="canvas-media-version-unavailable">
            <ImageOff className="size-5" aria-hidden />
            文件读不到了，可能已被清理
        </span>
    );
}

function formatDuration(ms: number) {
    const seconds = ms / 1000;
    return seconds >= 60 ? `${Math.floor(seconds / 60)} 分 ${Math.round(seconds % 60)} 秒` : `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} 秒`;
}

function formatVersionTime(value: string, now = new Date()) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    if (date.toDateString() === now.toDateString()) return `今天 ${time}`;
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return `昨天 ${time}`;
    const day = `${date.getMonth() + 1}月${date.getDate()}日`;
    return date.getFullYear() === now.getFullYear() ? `${day} ${time}` : `${date.getFullYear()}年${day} ${time}`;
}

function VersionDetails({ node, version, current }: { node: CanvasNodeData; version: CanvasMediaVersion; current?: CanvasMediaVersion }) {
    const copyText = useCopyText();
    const [expanded, setExpanded] = useState(false);
    const prompt = version.generation?.prompt?.trim() || "";
    const promptDiffers = Boolean(current && version.id !== current.id && prompt && prompt !== (current.generation?.prompt?.trim() || ""));
    const { media, generation } = version;
    const rows: Array<[string, string]> = [];
    if (generation?.model) rows.push(["模型", generation.model]);
    const resolution = media.naturalWidth && media.naturalHeight ? `${media.naturalWidth}×${media.naturalHeight}` : "";
    const ratio = generation?.size && generation.size !== "auto" ? generation.size : "";
    if (ratio || resolution) rows.push(["尺寸", [ratio, resolution].filter(Boolean).join(" · ")]);
    if (media.durationMs && node.type !== CanvasNodeType.Image) rows.push(["时长", formatDuration(media.durationMs)]);
    if (generation?.taskDurationMs) rows.push(["生成耗时", formatDuration(generation.taskDurationMs)]);
    if (generation?.references?.length) rows.push(["参考", `${generation.references.length} 个`]);
    const size = media.bytes ? formatBytes(media.bytes) : "";
    if (size) rows.push(["文件大小", size]);

    useEffect(() => setExpanded(false), [version.id]);

    return (
        <aside className="canvas-media-version-details" aria-label={`V${version.number} 的信息`}>
            <div className="canvas-media-version-details-head">
                <span className="canvas-media-version-number">V{version.number}</span>
                <span>{formatVersionTime(version.createdAt)}</span>
            </div>
            <span className="canvas-media-version-source">
                {version.source === "upload" ? "上传替换" : "生成"}
                {version.id === current?.id ? " · 当前显示" : ""}
            </span>
            {rows.length ? (
                <dl className="canvas-media-version-rows">
                    {rows.map(([label, value]) => (
                        <div key={label}>
                            <dt>{label}</dt>
                            <dd title={value}>{value}</dd>
                        </div>
                    ))}
                </dl>
            ) : null}
            <div className="canvas-media-version-prompt">
                <div className="canvas-media-version-prompt-head">
                    <span>提示词</span>
                    {promptDiffers ? <span className="canvas-media-version-tag">与当前不同</span> : null}
                </div>
                {prompt ? (
                    <>
                        <p className={expanded ? "is-expanded thin-scrollbar" : ""}>{prompt}</p>
                        <div className="canvas-media-version-prompt-actions">
                            <button type="button" onClick={() => copyText(prompt, "提示词已复制")}>
                                <Copy className="size-3" aria-hidden />
                                复制提示词
                            </button>
                            {prompt.length > 90 ? (
                                <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
                                    {expanded ? "收起" : "展开全部"}
                                </button>
                            ) : null}
                        </div>
                    </>
                ) : (
                    <p className="is-muted">{version.source === "upload" ? "上传的文件没有提示词" : "没有记录提示词"}</p>
                )}
            </div>
        </aside>
    );
}

function VersionThumb({ node, version, selected, current, onHover, onSelect, onAdopt }: { node: CanvasNodeData; version: CanvasMediaVersion; selected: boolean; current: boolean; onHover: () => void; onSelect: () => void; onAdopt: () => void }) {
    const preview = version.media.videoPreview;
    return (
        <button
            type="button"
            role="option"
            aria-selected={selected}
            data-version-id={version.id}
            title={current ? `V${version.number}（当前）` : `V${version.number}，双击切换`}
            className={`canvas-media-version-thumb${selected ? " is-selected" : ""}`}
            onPointerEnter={onHover}
            onFocus={onSelect}
            onClick={onSelect}
            onDoubleClick={onAdopt}
        >
            <span className="canvas-media-version-thumb-media">
                {node.type === CanvasNodeType.Image ? (
                    <CachedResourceImage storageKey={version.media.storageKey} src={version.media.previewContent || version.media.content} alt="" loading="lazy" draggable={false} fallback={<ImageOff className="size-4" aria-hidden />} />
                ) : node.type === CanvasNodeType.Video && (preview?.storageKey || preview?.content) ? (
                    <CachedResourceImage storageKey={preview.storageKey} src={preview.content} alt="" loading="lazy" draggable={false} fallback={<Film className="size-4" aria-hidden />} />
                ) : node.type === CanvasNodeType.Video ? (
                    <Film className="size-4" aria-hidden />
                ) : (
                    <Music className="size-4" aria-hidden />
                )}
                {current ? (
                    <span className="canvas-media-version-thumb-current">
                        <Check className="size-2.5" aria-hidden />
                        当前
                    </span>
                ) : null}
            </span>
            <span className="canvas-media-version-thumb-meta">
                <span>V{version.number}</span>
                <span>{formatVersionTime(version.createdAt)}</span>
            </span>
        </button>
    );
}

function PendingThumb({ progress, number }: { progress?: number; number: number }) {
    const percent = typeof progress === "number" && progress > 0 ? Math.min(99, Math.round(progress)) : undefined;
    return (
        <div className="canvas-media-version-thumb is-pending" aria-label={`V${number} 生成中`}>
            <span className="canvas-media-version-thumb-media">
                <LoaderCircle className="canvas-media-version-spinner is-inline" aria-hidden />
                {percent === undefined ? "生成中" : `${percent}%`}
            </span>
            <span className="canvas-media-version-thumb-meta">
                <span>V{number}</span>
            </span>
        </div>
    );
}
