import { useEffect, useRef, useState } from "react";
import { App, Button, Checkbox, Dropdown, Input, InputNumber, Popconfirm, Popover, Progress, Select, Tooltip, type InputRef } from "antd";
import { ChevronDown, Download, Eye, EyeOff, FileImage, GripVertical, Layers, LoaderCircle, Pencil, Redo2, Settings2, Undo2 } from "lucide-react";
import { motion, Reorder, useDragControls, useReducedMotion } from "motion/react";
import { AppDialog } from "@/components/ui/product/app-modal/app-dialog";
import { appConfirm } from "@/components/ui/product/app-modal/app-confirm";
import { type ImageLayer, type ImageLayersDocument } from "@/lib/image-layers/document";
import type { ImageLayersExport } from "@/lib/image-layers/encode";
import { assertUserScope, captureUserScope, userScopeMatches } from "@/lib/user-scope-guard";
import { subscribeUserScope } from "@/lib/user-scope";
import { getResourceBlob, resourceStorageKey, type RemoteResource } from "@/services/api/resources";
import { downloadImageLayersArtifact, exportImageLayers, exportImageLayersArchive, exportImageLayersPreview, saveImageLayersArtifact } from "@/services/image-layers/export";
import { saveOwnedOrBrowserBlob } from "@/services/desktop-media-save";
import { createReferenceLinkResolver } from "@/components/generation-reference-links";
import { modelOptionLabel, selectableModelsByCapability, useConfigStore } from "@/stores/use-config-store";
import { clearCompletedImageLayersReceipt, clearDeliveredImageLayersReceipt, ImageLayersTaskUnconfirmedError, readImageLayersReceipt, runImageLayersModel, SEEDREAM_LAYER_SIZE, type ImageLayersReceipt } from "@/services/image-layers/provider";
import { ImageLayersPreview } from "./image-layers-preview";
import { readImageLayersWork, saveImageLayersWork } from "@/services/image-layers/work";
import { imageLayersWorkFromDocument, type ImageLayersWork } from "@/lib/image-layers/work";
import { seedreamProtocolFamily } from "@/lib/seedream-image";
import { resolveModelRequestConfig } from "@/stores/use-config-store";
import "./image-layers.css";
import { getErrorMessage } from "@/lib/errors";

function useBlobUrl(blob?: Blob) {
    const [url, setUrl] = useState("");
    useEffect(() => {
        if (!blob) { setUrl(""); return; }
        const next = URL.createObjectURL(blob);
        setUrl(next);
        return () => URL.revokeObjectURL(next);
    }, [blob]);
    return url;
}

function LayerThumbnail({ layer }: { layer: ImageLayer }) {
    const url = useBlobUrl(layer.image);
    return <img className="image-layers-thumbnail" src={url || undefined} alt={`${layer.name} 缩略图`} />;
}

function SortableLayer({ layer, index, disabled, active, batchMode, selected, onActivate, onSelect, onPatch, onMove, onDrop }: { active: boolean; batchMode: boolean; selected: boolean; onActivate: () => void; onSelect: () => void; layer: ImageLayer; index: number; disabled: boolean; onPatch: (patch: Partial<ImageLayer>) => void; onMove: (offset: number) => void; onDrop: () => void }) {
    const controls = useDragControls();
    const reducedMotion = useReducedMotion();
    const nameInput = useRef<InputRef>(null);
    const settingsTrigger = useRef<HTMLButtonElement>(null);
    const [settingsOpen, setSettingsOpen] = useState(false);
    useEffect(() => { if (!active) setSettingsOpen(false); }, [active]);
    return <Reorder.Item value={layer.id} className={`image-layers-row${active ? " image-layers-row-active" : ""}${batchMode ? " image-layers-row-batch" : ""}${layer.visible ? "" : " image-layers-row-hidden"}`} dragListener={false} dragControls={controls} drag={disabled ? false : "y"} layout="position" transition={{ duration: reducedMotion ? 0 : 0.15 }} onDragEnd={onDrop} whileDrag={{ zIndex: 2 }} aria-label={layer.name} aria-current={active ? "true" : undefined} tabIndex={disabled ? -1 : 0} onClick={() => { if (!disabled) onActivate(); }} onFocus={() => { if (!disabled) onActivate(); }} onKeyDown={event => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onActivate(); } }} onKeyDownCapture={event => { if (settingsOpen && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); event.nativeEvent.stopImmediatePropagation(); setSettingsOpen(false); settingsTrigger.current?.focus(); } }}>
        {batchMode ? <Checkbox checked={selected} disabled={disabled} onChange={onSelect} aria-label={`选择 ${layer.name}`} /> : null}
        <button type="button" className="image-layers-drag" aria-label={`拖动排序 ${layer.name}`} disabled={disabled} onPointerDown={event => controls.start(event)} onKeyDown={event => { if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); onMove(event.key === "ArrowUp" ? 1 : -1); } }}>
            <GripVertical size={14} aria-hidden /><LayerThumbnail layer={layer} />
        </button>
        <div className="image-layers-row-content">
            <Input ref={nameInput} variant="borderless" value={layer.name} maxLength={128} size="small" disabled={disabled} aria-label={`图层 ${index + 1} 名称`} onChange={event => onPatch({ name: event.target.value })} suffix={<button type="button" className="image-layers-rename" aria-label={`重命名 ${layer.name}`} disabled={disabled} onClick={() => nameInput.current?.focus({ cursor: "all" })}><Pencil size={12} aria-hidden /></button>} />
            {active ? <Popover trigger="click" placement="bottomRight" open={settingsOpen && !disabled} onOpenChange={setSettingsOpen} destroyOnHidden content={<div className="image-layers-layer-settings">
                <label><span>不透明度</span><InputNumber size="small" min={0} max={100} suffix="%" value={Math.round(layer.opacity * 100)} disabled={disabled} aria-label={`图层 ${index + 1} 透明度百分比`} onChange={value => onPatch({ opacity: (value ?? 100) / 100 })} /></label>
                <label><span>X / Y 像素</span><InputNumber size="small" min={-8192} max={8192} precision={0} value={layer.left} disabled={disabled || layer.locked} aria-label={`${layer.name} X 坐标`} onChange={value => onPatch({ left: value ?? 0 })} /><InputNumber size="small" min={-8192} max={8192} precision={0} value={layer.top} disabled={disabled || layer.locked} aria-label={`${layer.name} Y 坐标`} onChange={value => onPatch({ top: value ?? 0 })} /></label>
                <Checkbox checked={Boolean(layer.locked)} disabled={disabled} onChange={event => onPatch({ locked: event.target.checked })}>锁定位置</Checkbox>
                <Button size="small" disabled={disabled || layer.locked || (layer.left === (layer.initialLeft ?? 0) && layer.top === (layer.initialTop ?? 0))} onClick={() => onPatch({ left: layer.initialLeft ?? 0, top: layer.initialTop ?? 0 })}>恢复初始位置</Button>
            </div>}><Tooltip title="图层设置"><Button ref={settingsTrigger} type="text" size="small" className="image-layers-properties-trigger" icon={<Settings2 size={15} aria-hidden />} aria-label={`图层设置 ${layer.name}`} aria-expanded={settingsOpen && !disabled} disabled={disabled} /></Tooltip></Popover> : null}
        </div>
        <Tooltip title={layer.visible ? "隐藏图层" : "显示图层"}><Button type="text" size="small" className="image-layers-visibility" icon={layer.visible ? <Eye size={16} aria-hidden /> : <EyeOff size={16} aria-hidden />} aria-label={`显示 ${layer.name}`} aria-pressed={layer.visible} disabled={disabled} onClick={() => onPatch({ visible: !layer.visible })} /></Tooltip>
    </Reorder.Item>;
}

export type ImageLayersApply = (document: ImageLayersDocument, work: ImageLayersWork, preview: Blob, signal: AbortSignal) => Promise<void>;
export type ImageLayersExtract = (document: ImageLayersDocument, layerIds: string[], signal: AbortSignal) => Promise<void>;

export default function ImageLayersDialog({ resourceId, projectId, initialWork, onApply, onExtract, applyLabel = "保存到分层节点", onClose }: { resourceId: string; projectId?: string; initialWork?: ImageLayersWork; onApply?: ImageLayersApply; onExtract?: ImageLayersExtract; applyLabel?: string; onClose: () => void }) {
    const config = useConfigStore(state => state.config);
    const models = selectableModelsByCapability(config, "image", "layer-decomposition");
    const { modal } = App.useApp();
    const [scope] = useState(captureUserScope);
    const [model, setModel] = useState(models.includes(config.imageModel) ? config.imageModel : models[0] || "");
    const [prompt, setPrompt] = useState("");
    const [layerCount, setLayerCount] = useState(4);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [activeId, setActiveId] = useState<string>();
    const [batchMode, setBatchMode] = useState(false);
    const [workReady, setWorkReady] = useState(false);
    const [dirty, setDirty] = useState(false);
    const history = useRef<{ past: ImageLayersDocument[]; future: ImageLayersDocument[] }>({ past: [], future: [] });
    const closeRef = useRef(onClose); closeRef.current = onClose;
    const [receipt, setReceipt] = useState<ImageLayersReceipt>();
    const [receiptReady, setReceiptReady] = useState(false);
    const [modelOperation, setModelOperation] = useState(false);
    const [sourceOpen, setSourceOpen] = useState(false);
    const [previewMode, setPreviewMode] = useState<"original" | "composite">("composite");
    const [sortNotice, setSortNotice] = useState("");
    const [document, setDocument] = useState<ImageLayersDocument>();
    const [original, setOriginal] = useState<Blob>();
    const [originalFailed, setOriginalFailed] = useState(false);
    const [artifact, setArtifact] = useState<ImageLayersExport>();
    const [compositePreview, setCompositePreview] = useState<Blob>();
    const [saved, setSaved] = useState<RemoteResource>();
    const [archive, setArchive] = useState<{ blob: Blob; resource?: RemoteResource }>();
    const [stage, setStage] = useState("");
    const [progress, setProgress] = useState(0);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const operation = useRef<AbortController | null>(null);
    const mounted = useRef(true);
    const originalUrl = useBlobUrl(original);
    const fileName = `分层作品_${resourceId.slice(0, 8)}.psd`;
    const live = () => mounted.current && userScopeMatches(scope);
    const selectedModel = models.includes(model) ? model : models[0] || "";

    useEffect(() => {
        mounted.current = true;
        setOriginalFailed(false);
        const controller = new AbortController();
        void getResourceBlob(resourceStorageKey(resourceId), { expectedScope: scope, signal: controller.signal }).then(blob => {
            if (!blob) throw new Error("源图读取失败，请关闭后重试");
            if (blob && live() && !controller.signal.aborted) setOriginal(blob);
        }).catch(cause => { if (live() && !controller.signal.aborted) { setOriginalFailed(true); setError(getErrorMessage(cause, "源图读取失败")); } });
        const unsubscribe = subscribeUserScope(() => { operation.current?.abort(); closeRef.current(); });
        return () => { mounted.current = false; controller.abort(); operation.current?.abort(); unsubscribe(); };
    }, [resourceId, scope]);

    useEffect(() => {
        let active = true;
        void readImageLayersReceipt(resourceId, scope).then(value => {
            if (active && live()) { setReceipt(value); setReceiptReady(true); }
        }).catch(cause => {
            if (active && live()) setError(getErrorMessage(cause, "拆层记录读取失败，请关闭后重试"));
        });
        return () => { active = false; };
    }, [resourceId, scope]);

    useEffect(() => {
        const controller = new AbortController();
        void readImageLayersWork(resourceId, scope, controller.signal, initialWork).then(value => {
            if (controller.signal.aborted || !live()) return;
            if (value) { setDocument(value); setActiveId(value.layers.at(-1)!.id); setSourceOpen(true); }
            setWorkReady(true);
        }).catch(cause => { if (!controller.signal.aborted && live()) { setError(getErrorMessage(cause, "作品读取失败")); } });
        return () => controller.abort();
    }, [resourceId, scope, initialWork]);

    useEffect(() => {
        if (!receiptReady || !workReady || !document?.taskId || receipt?.taskId !== document.taskId) return;
        let active = true;
        void clearDeliveredImageLayersReceipt(resourceId, scope, document.taskId).then(async cleared => {
            if (!cleared) return;
            const latest = await readImageLayersReceipt(resourceId, scope);
            if (active && live()) setReceipt(latest);
        }).catch(cause => {
            if (active && live()) setError(getErrorMessage(cause, "已完成任务记录清理失败"));
        });
        return () => { active = false; };
    }, [resourceId, scope, receiptReady, workReady, document?.taskId, receipt?.taskId]);

    const run = async (label: string, action: (signal: AbortSignal) => Promise<void>, isModelOperation = false) => {
        if (operation.current) return;
        const controller = new AbortController();
        operation.current = controller;
        setStage(label); setError(""); setNotice(""); setProgress(0);
        try { assertUserScope(scope); await action(controller.signal); }
        catch (cause) {
            if (live()) {
                if (controller.signal.aborted) setNotice(isModelOperation ? "已停止等待。已提交的拆层任务可能仍在上游运行，可继续获取原任务；不会自动重新提交" : "操作已停止，已有图层仍可重新导出");
                else setError(getErrorMessage(cause, "图层处理失败"));
            }
        } finally {
            if (operation.current === controller) operation.current = null;
            if (live()) setStage("");
        }
    };
    const decompose = () => run(receipt ? "正在获取原拆层任务" : "正在提交拆层任务", async signal => {
        setModelOperation(true);
        try {
            const next = await runImageLayersModel({
                sourceResourceId: resourceId, projectId, config, model: selectedModel, prompt, layerCount, expectedScope: scope, signal, resume: Boolean(receipt),
                resolveReferenceLinks: createReferenceLinkResolver(modal),
                onReceipt: value => { if (live()) setReceipt(value); },
                onTask: task => { if (live()) setStage(task.status === "queued" ? "拆层任务排队中" : task.status === "succeeded" ? "正在读取并校验图层" : "正在拆层与保存图层"); },
            });
            if (document?.taskId && document.taskId === next.taskId) {
                await clearDeliveredImageLayersReceipt(resourceId, scope, next.taskId);
                if (live()) { setReceipt(undefined); setSourceOpen(true); setNotice("原任务结果已保留，继续使用当前编辑内容"); }
                return;
            }
            const work = await saveImageLayersWork(next, resourceId, scope);
            await clearDeliveredImageLayersReceipt(resourceId, scope, next.taskId);
            if (live()) {
                history.current = { past: [], future: [] }; setActiveId(next.layers.at(-1)!.id); setSelectedIds([]); setBatchMode(false);
                setDirty(false);
                setDocument(next); setArtifact(undefined); setCompositePreview(undefined); setSaved(undefined); setArchive(undefined);
                setReceipt(undefined); setSourceOpen(true); setSortNotice("");
                setNotice("图层已取回，选择图层即可移动，预览实时更新");
            }
            if (onApply && live()) {
                setStage("正在保存分层节点");
                const preview = await exportImageLayersPreview(next, { signal, expectedScope: scope });
                await onApply(next, work, preview, signal);
                if (live()) { setCompositePreview(preview); setNotice("分层作品已保存，可编辑图层或按需拆出独立节点"); }
            }
        } finally {
            if (live()) {
                setModelOperation(false);
                try {
                    const latest = await readImageLayersReceipt(resourceId, scope);
                    if (live()) setReceipt(latest);
                } catch { if (live()) setReceiptReady(false); }
            }
        }
    }, true);
    const resetTask = (acknowledgedOperationId?: string): Promise<void> => run("正在核对原任务", async signal => {
        try {
            await clearCompletedImageLayersReceipt(resourceId, scope, signal, { acknowledgedOperationId });
        } catch (cause) {
            if (!(cause instanceof ImageLayersTaskUnconfirmedError) || !live() || signal.aborted) throw cause;
            appConfirm(modal, {
                title: "原拆层任务尚未确认结束",
                content: "原任务可能仍在上游运行或已产生费用。建议先继续获取原任务；如确定要重新拆层，可解除当前关联。原任务仍保留在任务中心，新的拆层请求可能重复计费。",
                okText: "确认风险，解除关联",
                cancelText: "保留原任务",
                onOk: () => { if (live()) return resetTask(cause.operationId); },
            });
            return;
        }
        if (live()) { setReceipt(undefined); setNotice(acknowledgedOperationId ? "已解除原任务关联。可重新拆层，可能产生新的模型费用；已有原任务仍可在任务中心查看" : "原任务已结束，可以重新拆层；重新开始会发起新的模型请求"); }
    });
    const invalidate = () => { setDirty(true); setArtifact(undefined); setCompositePreview(undefined); setSaved(undefined); setArchive(undefined); setNotice(""); };
    // 保存作品和下载合成图只需要合成 PNG：导出过的 PSD 自带同一份合成图，否则只合成、不写 PSD。
    const compositeOf = async (current: ImageLayersDocument, signal: AbortSignal) => {
        const cached = artifact?.preview ?? compositePreview;
        if (cached) return cached;
        const blob = await exportImageLayersPreview(current, { signal, expectedScope: scope });
        if (live()) setCompositePreview(blob);
        return blob;
    };
    const change = (layers: ImageLayer[]) => {
        if (!document || operation.current) return;
        history.current.past = [...history.current.past.slice(-49), document]; history.current.future = [];
        setDocument({ ...document, layers }); invalidate();
    };
    const travel = (redo: boolean) => {
        if (!document || operation.current) return;
        const from = redo ? history.current.future : history.current.past;
        const to = redo ? history.current.past : history.current.future;
        const next = from.pop(); if (!next) return;
        to.push(document); setDocument(next); invalidate();
    };
    const saveWork = () => document && run("正在保存分层作品", async signal => {
        const work = imageLayersWorkFromDocument(document, resourceId);
        if (onApply) await onApply(document, work, await compositeOf(document, signal), signal);
        await saveImageLayersWork(document, resourceId, scope);
        if (live()) setDirty(false);
        if (live()) setNotice(onApply ? "分层作品已保存，图层编辑与合成预览已保留" : "分层作品已保存到当前工作区，可关闭后继续编辑");
    });
    const extract = (ids: string[]) => document && onExtract && run("正在拆为独立节点", async signal => {
        await onExtract(document, ids, signal);
        if (live()) { setBatchMode(false); setSelectedIds([]); setNotice("已创建独立图片节点，分层作品仍保留；没有重新调用模型"); }
    });
    const patchLayer = (id: string, patch: Partial<ImageLayer>) => document && change(document.layers.map(layer => layer.id === id ? { ...layer, ...patch } : layer));
    const move = (index: number, offset: number) => {
        if (!document) return;
        const layers = [...document.layers], target = index + offset;
        if (target < 0 || target >= layers.length) return;
        [layers[index], layers[target]] = [layers[target], layers[index]];
        change(layers);
        setSortNotice(`${layers[target].name} 已移至从上往下第 ${layers.length - target} 层`);
    };
    const save = () => document && run("正在导出 PSD", async signal => {
        const exported = artifact ?? await exportImageLayers(document, { signal, expectedScope: scope, onProgress: (done, total) => { if (live()) setProgress(Math.round(done / total * 90)); } });
        assertUserScope(scope); signal.throwIfAborted();
        if (!live()) return;
        setArtifact(exported); setStage("正在保存与下载 PSD");
        const resource = saved ?? await saveImageLayersArtifact(exported.psd, fileName, scope, signal);
        assertUserScope(scope); signal.throwIfAborted();
        if (!live()) return;
        setSaved(resource);
        const result = await downloadImageLayersArtifact(resource, fileName, scope);
        if (live()) setNotice(result === "saved" ? "PSD 已保存到资源库，并已发起另存为或下载" : "PSD 已保存到资源库；已取消另存为，可再次下载");
    });
    const savePreview = () => document && run("正在下载合成图", async signal => {
        const preview = await compositeOf(document, signal);
        assertUserScope(scope); signal.throwIfAborted();
        if (!live()) return;
        const result = await saveOwnedOrBrowserBlob(fileName.replace(/\.psd$/, "_预览.png"), preview);
        if (live()) setNotice(result === "saved" ? "已发起合成图下载" : "已取消合成图下载");
    });
    const saveArchive = () => document && run("正在打包 PNG 图层包", async signal => {
        const blob = archive?.blob ?? await exportImageLayersArchive(document, { signal, expectedScope: scope });
        assertUserScope(scope); signal.throwIfAborted();
        if (live()) { setArchive({ blob, resource: archive?.resource }); setStage("正在保存 PNG 图层包"); }
        const name = fileName.replace(/\.psd$/, "_图层.zip");
        const resource = archive?.resource ?? await saveImageLayersArtifact(blob, name, scope, signal);
        assertUserScope(scope); signal.throwIfAborted();
        if (!live()) return;
        setArchive({ blob, resource }); setStage("正在下载 PNG 图层包，请留意另存为窗口");
        const result = await downloadImageLayersArtifact(resource, name, scope);
        if (live()) setNotice(result === "saved" ? "PNG 图层 ZIP 包已保存到资源库，并已发起另存为或下载" : "图层包已保存到资源库；已取消另存为，可再次下载");
    });

    const seedreamFamily = seedreamProtocolFamily(selectedModel, resolveModelRequestConfig(config, selectedModel).interfaceType);
    const seedreamLayers = seedreamFamily === "pro" || seedreamFamily === "flash";
    // Seedream 按输出张数计费，提交前写明口径；其他拆层协议没有统一口径，保留通用提示。
    const costNotice = seedreamLayers ? "将调用所选渠道并按输出张数计费：底图和每个图层各计一张，最多 17 张" : "将调用所选渠道，可能产生模型费用";
    const sourceControls = <div className="image-layers-source-content">
        <div className="image-layers-model-label"><span>拆层模型</span><Select aria-label="拆层模型" classNames={{ popup: { root: "image-layers-model-popup" } }} value={receipt?.model || selectedModel || undefined} disabled={Boolean(stage) || Boolean(receipt)} placeholder="选择拆层模型" options={(receipt && !models.includes(receipt.model) ? [receipt.model, ...models] : models).map(value => ({ value, label: modelOptionLabel(config, value) }))} onChange={setModel} /></div>
        {!seedreamLayers ? <label className="image-layers-model-label"><span>目标图层数</span><InputNumber min={2} max={16} precision={0} value={layerCount} disabled={Boolean(stage) || Boolean(receipt)} onChange={value => setLayerCount(value ?? 4)} /></label> : <p className="image-layers-note">{`Seedream 按 ${SEEDREAM_LAYER_SIZE} 输出 PNG，图层数由模型决定；底图和每个图层各按一张计费，在拆层提示词中写明要拆的元素可减少张数。`}</p>}
        {!models.length && !receipt ? <p className="image-layers-note">请在设置 → 模型中启用支持图片拆层的模型。</p> : null}
        <details className="image-layers-advanced">
            <summary><span>拆层提示词<span className="image-layers-optional">可选</span></span><ChevronDown size={14} aria-hidden /></summary>
            <label className="image-layers-model-label"><span className="image-layers-sr-only">拆层提示词</span><Input.TextArea aria-label="拆层提示词" value={prompt} disabled={Boolean(stage) || Boolean(receipt)} rows={3} placeholder={receipt ? "沿用原任务的提示词" : "例如：将人物、文字和背景分别拆层。"} onChange={event => setPrompt(event.target.value)} /></label>
        </details>
        {document || receipt ? <div className="image-layers-model-actions">
            {document ? !receipt ? <Popconfirm title="使用当前原图再次拆层？" description={`${costNotice}；成功后替换当前图层，失败时保留当前编辑结果。`} okText="再次拆层" cancelText="取消" onConfirm={() => void decompose()}><Button disabled={Boolean(stage) || !receiptReady || !workReady || !original || !selectedModel}>再次拆层</Button></Popconfirm> : <Button disabled={Boolean(stage) || !receiptReady} onClick={() => void decompose()}>继续获取原任务</Button> : null}
            {receipt ? <Popconfirm title="允许再次拆层？" description="将先核对原任务；重新开始会发起新的模型请求，可能产生费用。" onConfirm={() => void resetTask()} okText="允许重新拆层" cancelText="取消"><Button disabled={Boolean(stage) || !receiptReady}>重新拆层</Button></Popconfirm> : null}
        </div> : null}
    </div>;
    const close = () => {
        if (!dirty) { onClose(); return; }
        modal.confirm({ title: "图层修改尚未保存", content: "关闭会放弃本次未保存的移动、排序和属性修改。请先保存作品以便下次继续。", okText: "放弃修改并关闭", cancelText: "继续编辑", onOk: onClose });
    };
    const showingComposite = Boolean(document && previewMode === "composite");
    return <AppDialog open className="image-layers-dialog" title="图层编辑" size="wide" onClose={close} maskClosable={false} busy={Boolean(stage)} footer={<>
        <div className="image-layers-footer-info">
            <span className="image-layers-footer-meta">{document ? `${document.width} × ${document.height} px · ${document.layers.length} 个图层` : receipt ? "继续原任务，不会重新提交" : "自动拆层可能产生模型费用"}</span>
            <div className="image-layers-feedback">
            {stage ? <div role="status" className="image-layers-progress"><div><LoaderCircle size={14} className="image-layers-spinner" aria-hidden /><span>{stage}</span></div>{progress > 0 ? <Progress percent={progress} showInfo={false} /> : null}</div> : null}
            {error ? <p role="alert" className="image-layers-error">{error}</p> : null}
            {notice ? <p role="status" className="image-layers-note">{notice}</p> : null}
            </div>
        </div>
        <div className="image-layers-footer-actions">
        {document ? <Dropdown trigger={["click"]} menu={{ items: [
            ...(onExtract ? [{ key: "select", label: "拆出图层…", onClick: () => { setBatchMode(true); setSelectedIds([]); } }] : []),
            { key: "png", label: "下载图层包（PNG）", onClick: () => void saveArchive() },
            { key: "preview", label: "下载合成图", onClick: () => void savePreview() },
        ] }}><Button aria-label="更多操作" disabled={Boolean(stage)}>更多<ChevronDown size={14} aria-hidden /></Button></Dropdown> : null}
        {stage ? <Button onClick={() => operation.current?.abort()}>{modelOperation ? "停止等待" : "停止操作"}</Button> : null}
        {!document && !receipt ? <Popconfirm placement="topRight" title="使用当前原图开始拆层？" description={`${costNotice}。`} okText="开始拆层" cancelText="取消" onConfirm={() => void decompose()}><Button type="primary" aria-label="自动拆层" loading={modelOperation} disabled={Boolean(stage) || !receiptReady || !workReady || !original || !selectedModel}>自动拆层</Button></Popconfirm> : null}
        {!document && receipt ? <Button type="primary" aria-label="继续获取原任务" loading={modelOperation} disabled={Boolean(stage) || !receiptReady} onClick={() => void decompose()}>继续获取原任务</Button> : null}
        {document ? <Button icon={<Download size={15} aria-hidden />} disabled={Boolean(stage)} onClick={() => void save()}>导出 PSD</Button> : null}
        {document ? <Button type="primary" title={onApply ? applyLabel : undefined} disabled={Boolean(stage)} onClick={() => void saveWork()}>保存作品</Button> : null}
        </div>
    </>}>
        <div className="image-layers-panel" onKeyDown={event => {
            const target = event.target as HTMLElement;
            if (!document || event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey || target.closest("input, textarea, [contenteditable], [role='combobox'], [role='spinbutton']")) return;
            const key = event.key.toLowerCase();
            if (key !== "z" && !(event.ctrlKey && key === "y")) return;
            event.preventDefault(); event.stopPropagation(); travel(key === "y" || event.shiftKey);
        }}>
            <div className="image-layers-workspace">
                <section className="image-layers-preview" aria-label="画面预览">
                    <div className="image-layers-section-heading"><h3>画面预览</h3>{document ? <div className="image-layers-preview-toolbar">
                        <div className="image-layers-preview-actions" role="group" aria-label="编辑历史">
                            <Tooltip title="撤销（Ctrl / ⌘ Z）"><Button type="text" size="small" icon={<Undo2 size={16} aria-hidden />} aria-label="撤销" disabled={Boolean(stage) || !history.current.past.length} onClick={() => travel(false)} /></Tooltip>
                            <Tooltip title="重做（Ctrl / ⌘ Shift Z）"><Button type="text" size="small" icon={<Redo2 size={16} aria-hidden />} aria-label="重做" disabled={Boolean(stage) || !history.current.future.length} onClick={() => travel(true)} /></Tooltip>
                        </div>
                        <div className="image-layers-view-switch" role="group" aria-label="预览模式"><Button type="text" size="small" aria-pressed={!showingComposite} onClick={() => setPreviewMode("original")}>原图</Button><Button type="text" size="small" aria-pressed={showingComposite} onClick={() => setPreviewMode("composite")}>合成</Button></div>
                    </div> : null}</div>
                    <figure className="image-layers-preview-frame">{showingComposite && document ? <ImageLayersPreview document={document} selectedId={activeId} disabled={Boolean(stage)} onMove={(id, left, top) => patchLayer(id, { left, top })} /> : originalUrl ? <img src={originalUrl} alt="分层前的原图" /> : <p className="image-layers-note">{originalFailed ? "原图读取失败，请关闭后重试" : "正在读取原图"}</p>}</figure>
                    <div className="image-layers-preview-meta"><span className="image-layers-format" aria-label="输出格式 Photoshop PSD"><FileImage size={14} aria-hidden />PSD · 独立图层</span><span>{showingComposite ? "当前合成效果" : "原图 · 保持比例"}</span></div>
                    {document ? <p className="image-layers-note">选中图层后拖动预览 · 方向键微调 · Shift 加速</p> : null}
                </section>
                <div className="image-layers-sidebar">
                    {document ? <section aria-label="图层列表" className="image-layers-editor">
                    <div className="image-layers-section-heading"><h3><Layers size={16} aria-hidden />图层<span className="image-layers-count">{document.layers.length}</span></h3>{batchMode ? <div className="image-layers-batch-actions"><Checkbox aria-label="全选图层" checked={selectedIds.length === document.layers.length} indeterminate={selectedIds.length > 0 && selectedIds.length < document.layers.length} disabled={Boolean(stage)} onChange={event => setSelectedIds(event.target.checked ? document.layers.map(layer => layer.id) : [])}>全选</Checkbox><Button size="small" type="text" disabled={Boolean(stage)} onClick={() => { setBatchMode(false); setSelectedIds([]); }}>取消</Button><Button size="small" disabled={Boolean(stage) || !selectedIds.length} onClick={() => void extract(selectedIds)}>拆出（{selectedIds.length}）</Button></div> : <span className="image-layers-note">拖拽排序</span>}</div>
                    <motion.div layoutScroll className="image-layers-list-scroll"><Reorder.Group axis="y" values={[...document.layers].reverse().map(layer => layer.id)} onReorder={ids => { if (!operation.current) change(ids.map(id => document.layers.find(layer => layer.id === id)!).reverse()); }} className="image-layers-list" aria-label="从顶层到底层排列的图层">
                        {[...document.layers].reverse().map((layer, visualIndex) => <SortableLayer key={layer.id} layer={layer} index={document.layers.length - visualIndex - 1} active={layer.id === activeId} batchMode={batchMode} onActivate={() => { setActiveId(layer.id); setPreviewMode("composite"); }} selected={selectedIds.includes(layer.id)} onSelect={() => setSelectedIds(ids => ids.includes(layer.id) ? ids.filter(id => id !== layer.id) : [layer.id, ...ids])} disabled={Boolean(stage)} onPatch={patch => patchLayer(layer.id, patch)} onMove={offset => move(document.layers.length - visualIndex - 1, offset)} onDrop={() => setSortNotice("图层顺序已更新，预览已同步")} />)}
                    </Reorder.Group></motion.div>
                    <span className="image-layers-sr-only" role="status">{sortNotice}</span>
                    </section> : <section className="image-layers-settings" aria-label="拆层设置"><div className="image-layers-section-heading"><h3>转换设置</h3></div>{sourceControls}<p className="image-layers-note">AI 自动拆分图像图层，不还原原始设计稿中的文字与矢量对象。</p></section>}
                    {document ? <details className="image-layers-source" open={sourceOpen} onToggle={event => setSourceOpen(event.currentTarget.open)}><summary><span>拆层设置</span><ChevronDown size={14} aria-hidden /></summary>{sourceControls}</details> : null}
                </div>
            </div>
        </div>
    </AppDialog>;
}
