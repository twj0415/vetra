import type { ImageLayersDocument } from "@/lib/image-layers/document";
import type { ImageLayersWork } from "@/lib/image-layers/work";
import { assertUserScope, type CapturedUserScope } from "@/lib/user-scope-guard";
import { getResource, resourceFileUrl, resourceIdFromStorageKey, resourceStorageKey, uploadResourceFile } from "@/services/api/resources";
import { persistWorkspaceAssetLink } from "@/services/workspace-asset-repository";
import { useAssetStore, type ImageAsset } from "@/stores/use-asset-store";

export async function saveImageLayersAsset(document: ImageLayersDocument, work: ImageLayersWork, preview: Blob, scope: CapturedUserScope, signal: AbortSignal, projectId?: string) {
    assertUserScope(scope); signal.throwIfAborted();
    const existing = useAssetStore.getState().assets.find(item => item.kind === "image" && item.metadata?.source === "image-layers-work" && JSON.stringify(item.metadata.imageLayersWork) === JSON.stringify(work));
    if (existing) {
        await persistWorkspaceAssetLink({ asset: existing, domainProjectId: projectId, signal, expectedScope: scope });
        assertUserScope(scope); signal.throwIfAborted();
        return existing.id;
    }
    const resource = await uploadResourceFile(preview, "image", { fileName: "分层作品.png", expectedScope: scope, signal });
    assertUserScope(scope); signal.throwIfAborted();
    const store = useAssetStore.getState();
    const coverUrl = resourceFileUrl(resource.id);
    const metadata = { source: "image-layers-work", imageLayersWork: work };
    const data = { dataUrl: "", storageKey: resourceStorageKey(resource.id), width: document.width, height: document.height, bytes: preview.size, mimeType: "image/png" };
    // 同一原图只保留一份分层作品素材：再次保存时替换合成图和作品数据，保留用户改过的标题、标签与项目关联。
    const current = store.assets.find(item => item.kind === "image" && item.status !== "archived" && item.metadata?.source === "image-layers-work" && (item.metadata.imageLayersWork as ImageLayersWork | undefined)?.sourceResourceId === work.sourceResourceId);
    const id = current?.id ?? store.addAsset({ kind: "image", title: "分层作品", coverUrl, tags: ["图层"], status: "confirmed", source: "拆分图层", metadata, data });
    if (current) store.updateAsset(current.id, { coverUrl, data, metadata: { ...current.metadata, ...metadata } });
    await persistWorkspaceAssetLink({ asset: useAssetStore.getState().assets.find(item => item.id === id)!, domainProjectId: projectId, signal, expectedScope: scope });
    assertUserScope(scope); signal.throwIfAborted();
    return id;
}

export async function saveImageLayerAssets(document: ImageLayersDocument, ids: string[], scope: CapturedUserScope, signal: AbortSignal, projectId?: string) {
    const saved: string[] = [];
    for (const layer of document.layers.filter(item => ids.includes(item.id))) {
        assertUserScope(scope); signal.throwIfAborted();
        const resourceId = resourceIdFromStorageKey(layer.storageKey);
        if (!resourceId) throw new Error("图层资源尚未保存");
        const resource = await getResource(resourceId, { expectedScope: scope, signal });
        assertUserScope(scope); signal.throwIfAborted();
        if (resource.status !== "ready" || resource.kind !== "image") throw new Error("图层资源尚未就绪");
        const store = useAssetStore.getState();
        const existing = store.assets.find(item => item.kind === "image" && item.data.storageKey === layer.storageKey) as ImageAsset | undefined;
        const id = existing?.id || store.addAsset({ kind: "image", title: layer.name, coverUrl: resourceFileUrl(resourceId), tags: ["图层"], status: "confirmed", source: "拆分图层", data: { dataUrl: "", storageKey: layer.storageKey, width: layer.imageWidth ?? document.width, height: layer.imageHeight ?? document.height, bytes: layer.image.size, mimeType: layer.mimeType || layer.image.type || "image/png" } });
        assertUserScope(scope); signal.throwIfAborted();
        await persistWorkspaceAssetLink({ asset: useAssetStore.getState().assets.find(item => item.id === id)!, domainProjectId: projectId, signal, expectedScope: scope });
        saved.push(id);
    }
    if (!saved.length) throw new Error("请先选择要拆出的图层");
    assertUserScope(scope); signal.throwIfAborted();
    return saved;
}
