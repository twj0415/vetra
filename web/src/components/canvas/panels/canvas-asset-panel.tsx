import { App } from "antd";
import { AudioLines, FileText, Images, LoaderCircle, Play, Plus, Upload, UserRound, Video } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";

import { CachedResourceImage } from "@/components/cached-resource-image";
import { localAssetToInsertPayload, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { buildProjectAssetEntries, projectAssetEntryPresentation, resolveProjectAssetInsertPayload, type ProjectAssetEntry } from "@/components/canvas/canvas-project-asset-modal";
import { CANVAS_ASSET_DND_TYPE, registerCanvasAssetDrag } from "@/lib/canvas/canvas-asset-drag";
import { canvasVideoAssetPreviewUrl } from "@/lib/canvas/canvas-media-preview";
import { captureUserScope, isUserScopeAbandonedError, userScopeMatches, type CapturedUserScope } from "@/lib/user-scope-guard";
import type { ProjectDetail } from "@/services/api/projects";
import { useAssetStore, type Asset } from "@/stores/use-asset-store";

import { CanvasSideIconButton, CanvasSidePanelChips, CanvasSidePanelEmpty, CanvasSidePanelHeader, CanvasSidePanelSearch, type CanvasSideChipOption } from "./canvas-side-panel-parts";
import type { CanvasSidePanelActions } from "./canvas-side-panel-types";
import { getErrorMessage } from "@/lib/errors";

type AssetKind = "character" | "image" | "video" | "audio" | "text";
type AssetFilter = AssetKind | "all";

type PanelAsset = {
    id: string;
    title: string;
    kind: AssetKind;
    imageUrl?: string;
    imageStorageKey?: string;
    contain?: boolean;
    durationMs?: number;
    text?: string;
    searchText: string;
    resolve: (expectedScope: CapturedUserScope) => Promise<InsertAssetPayload> | InsertAssetPayload;
};

const PAGE_SIZE = 40;
const KIND_LABELS: Record<AssetKind, string> = { character: "角色", image: "图片", video: "视频", audio: "音频", text: "文本" };

/**
 * 资产面板：自由画布看个人资产库，关联短剧项目的画布看项目资产（与项目资产弹窗同一来源）。
 * 点击插入到可见区域中央，拖到画布上插入到落点。
 */
export function CanvasAssetPanel({ personalAssets, linkedProject, readOnly, actions, onClose }: {
    personalAssets: Asset[];
    linkedProject?: { name: string; detail?: ProjectDetail };
    readOnly: boolean;
    actions: CanvasSidePanelActions;
    onClose: () => void;
}) {
    const { message } = App.useApp();
    const storeAssets = useAssetStore((state) => state.assets);
    const [filter, setFilter] = useState<AssetFilter>("all");
    const [query, setQuery] = useState("");
    const keyword = useDeferredValue(query.trim().toLocaleLowerCase());
    const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
    const [busyId, setBusyId] = useState("");
    const scrollRef = useRef<HTMLDivElement>(null);
    const sentinelRef = useRef<HTMLDivElement>(null);
    const projectLoading = Boolean(linkedProject && !linkedProject.detail);

    const items = useMemo<PanelAsset[]>(() => {
        if (linkedProject) return linkedProject.detail ? buildProjectAssetEntries(linkedProject.detail, storeAssets).flatMap(fromProjectEntry) : [];
        return personalAssets.flatMap(fromPersonalAsset);
    }, [linkedProject, personalAssets, storeAssets]);
    const matched = useMemo(() => (keyword ? items.filter((item) => item.searchText.toLocaleLowerCase().includes(keyword)) : items), [items, keyword]);
    const counts = useMemo(() => {
        const result: Record<AssetFilter, number> = { all: matched.length, character: 0, image: 0, video: 0, audio: 0, text: 0 };
        for (const item of matched) result[item.kind] += 1;
        return result;
    }, [matched]);
    const filtered = useMemo(() => (filter === "all" ? matched : matched.filter((item) => item.kind === filter)), [filter, matched]);
    const visible = filtered.slice(0, visibleCount);

    useEffect(() => setVisibleCount(PAGE_SIZE), [filter, keyword]);
    useEffect(() => {
        const sentinel = sentinelRef.current;
        if (!sentinel || visible.length >= filtered.length) return;
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) setVisibleCount((count) => count + PAGE_SIZE);
        }, { root: scrollRef.current, rootMargin: "240px 0px" });
        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [filtered.length, visible.length]);

    const chipOptions: CanvasSideChipOption<AssetFilter>[] = [
        { value: "all", label: "全部" },
        ...(linkedProject && counts.character ? [{ value: "character" as const, label: "角色", count: counts.character }] : []),
        { value: "image", label: "图片", count: counts.image },
        { value: "video", label: "视频", count: counts.video },
        { value: "audio", label: "音频", count: counts.audio },
        { value: "text", label: "文本", count: counts.text },
    ];

    const insert = async (item: PanelAsset) => {
        if (readOnly || busyId) return;
        const expectedScope = captureUserScope();
        setBusyId(item.id);
        try {
            let payload: InsertAssetPayload;
            try {
                payload = await item.resolve(expectedScope);
            } catch (error) {
                if (!isUserScopeAbandonedError(error) && userScopeMatches(expectedScope)) message.error(getErrorMessage(error, "资产读取失败，请重试"));
                return;
            }
            // 插入失败的原因由画布插入流程提示，这里不重复弹出。
            await actions.insertAssets([payload], undefined, expectedScope).catch(() => undefined);
        } finally {
            setBusyId("");
        }
    };

    const startDrag = (event: DragEvent<HTMLElement>, item: PanelAsset) => {
        const expectedScope = captureUserScope();
        const token = registerCanvasAssetDrag(async () => [await item.resolve(expectedScope)]);
        event.dataTransfer.setData(CANVAS_ASSET_DND_TYPE, token);
        event.dataTransfer.effectAllowed = "copy";
    };

    return (
        <>
            <CanvasSidePanelHeader
                title="资产"
                meta={linkedProject ? `作品 · ${linkedProject.name}` : "我的资产库"}
                onClose={onClose}
                actions={readOnly ? null : <CanvasSideIconButton label="上传文件到画布" icon={<Upload />} onClick={actions.uploadFiles} />}
            />
            {items.length ? (
                <>
                    <CanvasSidePanelSearch value={query} onChange={setQuery} label="搜索资产" placeholder="搜索资产名称或标签" />
                    <CanvasSidePanelChips<AssetFilter> label="按类型筛选资产" value={filter} onChange={setFilter} options={chipOptions} />
                </>
            ) : null}
            <div ref={scrollRef} className="canvas-side-panel-body thin-scrollbar">
                {projectLoading ? (
                    <CanvasSidePanelEmpty icon={<LoaderCircle className="animate-spin motion-reduce:animate-none" />} title="正在读取作品资产…" />
                ) : !items.length ? (
                    linkedProject ? (
                        <CanvasSidePanelEmpty icon={<Images />} title="作品还没有可引用的资产" description="先在作品里确认角色，或把素材关联到作品。" />
                    ) : (
                        <CanvasSidePanelEmpty
                            icon={<Images />}
                            title="资产库还没有内容"
                            description="上传图片、视频、音频或文本后，可以从这里拖到画布。"
                            action={readOnly ? undefined : <button type="button" className="canvas-side-text-button" onClick={actions.uploadFiles}><Upload />上传文件</button>}
                        />
                    )
                ) : !filtered.length ? (
                    <CanvasSidePanelEmpty icon={<Images />} title="没有匹配的资产" description="换个关键词或类型再试。" />
                ) : (
                    <div className="canvas-asset-grid">
                        {visible.map((item) => (
                            <AssetCard key={item.id} item={item} readOnly={readOnly} busy={busyId === item.id} onInsert={() => void insert(item)} onDragStart={(event) => startDrag(event, item)} />
                        ))}
                        {visible.length < filtered.length ? <div ref={sentinelRef} className="canvas-asset-more" aria-hidden /> : null}
                    </div>
                )}
            </div>
            {filtered.length ? (
                <footer className="canvas-side-panel-footer">
                    <span>共 {filtered.length.toLocaleString("zh-CN")} 项</span>
                    {readOnly ? null : <span>拖到画布，或点击插入</span>}
                </footer>
            ) : null}
        </>
    );
}

function AssetCard({ item, readOnly, busy, onInsert, onDragStart }: { item: PanelAsset; readOnly: boolean; busy: boolean; onInsert: () => void; onDragStart: (event: DragEvent<HTMLElement>) => void }) {
    const tag = item.kind === "video" || item.kind === "audio"
        ? `${KIND_LABELS[item.kind]}${item.durationMs ? ` ${formatDuration(item.durationMs)}` : ""}`
        : item.kind === "text" || item.kind === "character" ? KIND_LABELS[item.kind] : "";
    const thumb = (
        <span className={`canvas-asset-card-thumb${item.contain ? " is-contain" : ""}`}>
            <AssetThumb item={item} />
            {tag ? <span className="canvas-asset-card-tag">{tag}</span> : null}
            {readOnly ? null : (
                <span className="canvas-asset-card-hover" aria-hidden>
                    <span>{busy ? <LoaderCircle className="size-3 animate-spin motion-reduce:animate-none" /> : <Plus className="size-3" />}{busy ? "插入中" : "插入画布"}</span>
                </span>
            )}
        </span>
    );
    if (readOnly) {
        return (
            <div className="canvas-asset-card">
                {thumb}
                <span className="canvas-asset-card-name" title={item.title}>{item.title}</span>
            </div>
        );
    }
    return (
        <button type="button" className={`canvas-asset-card${busy ? " is-busy" : ""}`} draggable aria-busy={busy} aria-label={`${item.title}，点击插入画布，也可以拖到画布上的指定位置`} onClick={onInsert} onDragStart={onDragStart}>
            {thumb}
            <span className="canvas-asset-card-name">{item.title}</span>
        </button>
    );
}

function AssetThumb({ item }: { item: PanelAsset }) {
    const icon: ReactNode = item.kind === "video" ? <Video /> : item.kind === "audio" ? <AudioLines /> : item.kind === "text" ? <FileText /> : item.kind === "character" ? <UserRound /> : <Images />;
    if (item.kind === "text" && item.text) return <span className="canvas-asset-card-text">{item.text}</span>;
    if (item.imageUrl || item.imageStorageKey) {
        return (
            <>
                <CachedResourceImage storageKey={item.imageStorageKey} src={item.imageUrl || ""} alt="" loading="lazy" decoding="async" draggable={false} fallback={icon} loadingFallback={icon} />
                {item.kind === "video" ? <span className="canvas-side-thumb-overlay"><Play className="size-4" /></span> : null}
            </>
        );
    }
    return <>{icon}</>;
}

function fromPersonalAsset(asset: Asset): PanelAsset[] {
    const searchText = [asset.title, ...(asset.tags || [])].join(" ");
    if (asset.kind === "image") return [{ id: asset.id, title: asset.title, kind: "image", imageUrl: asset.coverUrl || asset.data.dataUrl, imageStorageKey: asset.data.storageKey, searchText, resolve: () => localAssetToInsertPayload(asset) }];
    if (asset.kind === "video") return [{ id: asset.id, title: asset.title, kind: "video", imageUrl: canvasVideoAssetPreviewUrl(asset.data.url, asset.coverUrl), durationMs: asset.data.durationMs, searchText, resolve: () => localAssetToInsertPayload(asset) }];
    if (asset.kind === "audio") return [{ id: asset.id, title: asset.title, kind: "audio", durationMs: asset.data.durationMs, searchText, resolve: () => localAssetToInsertPayload(asset) }];
    if (asset.kind === "text") return [{ id: asset.id, title: asset.title, kind: "text", text: asset.data.content.slice(0, 200), searchText: `${searchText} ${asset.data.content.slice(0, 400)}`, resolve: () => localAssetToInsertPayload(asset) }];
    return [];
}

function fromProjectEntry(entry: ProjectAssetEntry): PanelAsset[] {
    const presentation = projectAssetEntryPresentation(entry);
    const media = entry.media;
    const kind: AssetKind = entry.character ? "character" : presentation.mediaKind || "image";
    const mediaImage = media?.kind === "image" ? { url: media.coverUrl || media.data.dataUrl, storageKey: media.data.storageKey } : media?.kind === "video" ? { url: canvasVideoAssetPreviewUrl(media.data.url, media.coverUrl), storageKey: undefined } : undefined;
    const durationMs = media?.kind === "video" || media?.kind === "audio" ? media.data.durationMs : entry.project?.durationMs;
    return [{
        id: entry.id,
        title: presentation.title,
        kind,
        imageUrl: presentation.imageUrl || mediaImage?.url,
        imageStorageKey: presentation.imageStorageKey || mediaImage?.storageKey,
        contain: presentation.imageFit === "contain",
        durationMs,
        text: media?.kind === "text" ? media.data.content.slice(0, 200) : entry.project?.previewText?.slice(0, 200),
        searchText: `${presentation.title} ${presentation.searchText}`,
        resolve: (expectedScope) => resolveProjectAssetInsertPayload(entry, expectedScope),
    }];
}

function formatDuration(durationMs: number) {
    const seconds = Math.max(0, Math.round(durationMs / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
