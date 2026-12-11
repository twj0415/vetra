import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Popover, Tooltip } from "antd";
import { Download, Ellipsis } from "lucide-react";
import { mediaFileExtension } from "@/lib/canvas/canvas-media-download";
import { assertUserScope, captureUserScope, userScopeMatches } from "@/lib/user-scope-guard";
import { useAssetStore } from "@/stores/use-asset-store";
import { saveImageLayersAsset, saveImageLayerAssets } from "@/services/image-layers/assets";
import type { ImageLayersWork } from "@/lib/image-layers/work";
import type { ImageLayersApply, ImageLayersExtract } from "@/components/image-layers/image-layers-dialog";
import { resourceFileUrl, type RemoteResource } from "@/services/api/resources";
import { downloadOwnedOrBrowserMedia, revealOwnedMedia, supportsNativeOwnedMediaSave } from "@/services/desktop-media-save";
import { getErrorMessage } from "@/lib/errors";

const ImageLayersDialog = lazy(() => import("@/components/image-layers/image-layers-dialog"));

export function CreationFileActions({ resourceId, resource, assetId, projectId, kind, browserUrl, children, more, metadata, onAddToCanvas }: { resourceId: string; resource?: RemoteResource; assetId?: string; projectId?: string; kind: "image" | "video"; browserUrl?: string; children?: ReactNode; more?: ReactNode; metadata?: ReactNode; onAddToCanvas?: (ids: string[]) => void }) {
    const [busy, setBusy] = useState(false), [notice, setNotice] = useState(""), [error, setError] = useState("");
    const action = useRef(false), epoch = useRef(0);
    const [layersOpen, setLayersOpen] = useState(false);
    const layerScope = useRef(captureUserScope());
    const [initialLayersWork, setInitialLayersWork] = useState<ImageLayersWork>();
    const workAssetId = useAssetStore(state => state.assets.find(item => item.kind === "image" && item.metadata?.source === "image-layers-work" && (item.metadata?.imageLayersWork as { sourceResourceId?: string } | undefined)?.sourceResourceId === resourceId)?.id);
    const applyLayers: ImageLayersApply = async (document, work, preview, signal) => {
        await saveImageLayersAsset(document, work, preview, layerScope.current, signal, projectId);
    };
    const extractLayers: ImageLayersExtract = async (document, ids, signal) => {
        const savedIds = await saveImageLayerAssets(document, ids, layerScope.current, signal, projectId);
        assertUserScope(layerScope.current); signal.throwIfAborted();
        onAddToCanvas?.(savedIds);
    };
    const [moreOpen, setMoreOpen] = useState(false);
    const moreTrigger = useRef<HTMLButtonElement>(null), moreContent = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!moreOpen) return;
        const frame = requestAnimationFrame(() => moreContent.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus());
        return () => cancelAnimationFrame(frame);
    }, [moreOpen]);
    const closeLayers = useCallback(() => setLayersOpen(false), []);
    useEffect(() => setLayersOpen(false), [resourceId]);
    useEffect(() => { epoch.current++; action.current = false; setBusy(false); setMoreOpen(false); setNotice(""); setError(""); return () => { epoch.current++; }; }, [resourceId, assetId]);
    const desktop = supportsNativeOwnedMediaSave();
    const ready = Boolean(resourceId && resource?.id === resourceId && resource.status === "ready");
    const localFile = ready && resource?.provider === "local";
    const canSave = desktop ? localFile : ready || Boolean(browserUrl);
    const run = async (operation: "save" | "reveal") => {
        if (action.current || operation === "save" && !canSave || operation === "reveal" && !localFile) return;
        const expected = captureUserScope(), current = epoch.current;
        action.current = true; setBusy(true); setNotice(""); setError("");
        try {
            if (operation === "reveal") await revealOwnedMedia(resourceId);
            else {
                const extension = mediaFileExtension(resource?.mimeType, resource?.objectKey || browserUrl);
                const fileName = `${kind === "image" ? "生成图片" : "生成视频"}${resourceId ? "_" + resourceId.slice(0, 8) : ""}${extension ? "." + extension : ""}`;
                const result = await downloadOwnedOrBrowserMedia({ fileName, resourceId, browserUrl: ready ? resourceFileUrl(resourceId) : browserUrl });
                if ((result === "saved-to-disk" || (result === "saved" && desktop)) && current === epoch.current && userScopeMatches(expected)) setNotice("已保存到所选位置");
            }
        } catch (cause) { if (current === epoch.current && userScopeMatches(expected)) setError(getErrorMessage(cause, "文件操作未完成，请重试")); }
        finally { if (current === epoch.current && userScopeMatches(expected)) { action.current = false; setBusy(false); } }
    };
    return <>
        <div className="creation-media-actions" role="group" aria-label="作品操作">
            <div className="creation-media-commands">
                {children}
                <Popover trigger="click" open={moreOpen} onOpenChange={setMoreOpen} placement="topLeft" arrow={false} classNames={{ root: "creation-file-menu" }} content={<div ref={moreContent} className="creation-artifact-more" onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setMoreOpen(false); moreTrigger.current?.focus(); } }} onClick={event => { if ((event.target as Element).closest("button:not(:disabled), a[href]")) setMoreOpen(false); }}>
                    <div className="creation-file-commands" role="group" aria-label="更多作品操作">
                        <Tooltip title={canSave ? undefined : "正在保存原文件，完成后可用"}><span><Button type="text" className="creation-artifact-menu-item" icon={<Download size={14} aria-hidden />} disabled={!canSave || busy} loading={busy} onClick={() => void run("save")}>另存为</Button></span></Tooltip>
                        {kind === "image" ? <Tooltip title={ready ? undefined : "正在保存原文件，完成后可用"}><span><Button type="text" className="creation-artifact-menu-item" disabled={!ready || busy} onClick={() => { layerScope.current = captureUserScope(); const asset = useAssetStore.getState().assets.find(item => item.id === workAssetId); setInitialLayersWork(asset?.metadata?.imageLayersWork as ImageLayersWork | undefined); setLayersOpen(true); }}>图片分层</Button></span></Tooltip> : null}
                        {desktop ? <Tooltip title={localFile ? undefined : "作品原文件尚未保存到本地"}><span><Button type="text" className="creation-artifact-menu-item" disabled={!localFile || busy} onClick={() => void run("reveal")}>在本地打开</Button></span></Tooltip> : null}
                    </div>
                    {workAssetId && onAddToCanvas ? <Button type="text" className="creation-artifact-menu-item" onClick={() => onAddToCanvas([workAssetId])}>将分层作品添加到画布</Button> : null}
                    {more}
                </div>}><Tooltip title={moreOpen ? undefined : "更多"}><Button ref={moreTrigger} type="text" shape="circle" className="creation-artifact-command" aria-label="更多" aria-expanded={moreOpen} icon={<Ellipsis size={16} aria-hidden />} /></Tooltip></Popover>
            </div>
            <div className="creation-media-metadata">{metadata}</div>
        </div>
        {notice ? <p className="creation-chat-hint" role="status">{notice}</p> : null}
        {error ? <p className="creation-chat-error" role="alert">{error}</p> : null}
        {layersOpen && ready && kind === "image" ? <Suspense fallback={<p className="creation-chat-hint" role="status">正在加载图层编辑器…</p>}><ImageLayersDialog resourceId={resourceId} projectId={projectId} initialWork={initialLayersWork} applyLabel="保存分层作品到资产库" onApply={onAddToCanvas ? applyLayers : undefined} onExtract={onAddToCanvas ? extractLayers : undefined} onClose={closeLayers} /></Suspense> : null}
    </>;
}
