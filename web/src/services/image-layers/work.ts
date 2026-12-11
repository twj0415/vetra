import { localForageStorageForScope } from "@/lib/localforage-storage";
import { assertUserScope, type CapturedUserScope } from "@/lib/user-scope-guard";
import { imageLayersWorkFromDocument, loadImageLayersWork, type ImageLayersWork } from "@/lib/image-layers/work";
import type { ImageLayersDocument } from "@/lib/image-layers/document";
import { getResourceBlob } from "@/services/api/resources";

const key = (source: string) => "image-layers-work:" + source;

export async function readImageLayersWork(source: string, scope: CapturedUserScope, signal: AbortSignal, initial?: ImageLayersWork) {
    assertUserScope(scope);
    const raw = initial ? undefined : await localForageStorageForScope(scope.userScope).getItem(key(source));
    assertUserScope(scope); signal.throwIfAborted();
    const work = initial || (raw ? JSON.parse(raw) as ImageLayersWork : undefined);
    if (!work) return;
    if (work.sourceResourceId !== source) throw new Error("分层作品与原图不匹配");
    return loadImageLayersWork(work, storageKey => getResourceBlob(storageKey, { expectedScope: scope, signal }), signal);
}

export async function saveImageLayersWork(document: ImageLayersDocument, source: string, scope: CapturedUserScope) {
    assertUserScope(scope);
    const work = imageLayersWorkFromDocument(document, source);
    await localForageStorageForScope(scope.userScope).setItem(key(source), JSON.stringify(work));
    assertUserScope(scope);
    return work;
}
