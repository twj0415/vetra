import { MEDIA_FILES_STORE_NAME, localForageInstance } from "@/lib/localforage-storage";
import { getActiveUserScope } from "@/lib/user-scope";

const mediaFiles = localForageInstance(MEDIA_FILES_STORE_NAME);
const activePreviews = new Map<string, string>();

function rememberPreview(key: string, blob: Blob, previewUrl?: string) {
    const preview = previewUrl || URL.createObjectURL(blob);
    activePreviews.set(key, preview);
    return preview;
}

export async function saveLocalMedia(key: string, blob: Blob, previewUrl?: string) {
    await mediaFiles.setItem(key, blob);
    return rememberPreview(key, blob, previewUrl);
}

export function getLocalMediaBlob(key: string) {
    return mediaFiles.getItem<Blob>(key);
}

export async function resolveLocalMediaUrl(key: string, fallback = "") {
    const existing = activePreviews.get(key);
    if (existing) return existing;

    const blob = await getLocalMediaBlob(key);
    const concurrentPreview = activePreviews.get(key);
    if (concurrentPreview) return concurrentPreview;
    return blob ? rememberPreview(key, blob) : fallback;
}

export async function setLocalMediaBlob(key: string, blob: Blob) {
    return saveLocalMedia(key, blob);
}

async function removeMediaFile(key: string) {
    const previous = activePreviews.get(key);
    if (previous) URL.revokeObjectURL(previous);
    activePreviews.delete(key);
    await mediaFiles.removeItem(key);
}

export async function deleteLocalMedia(keys: Iterable<string>) {
    await Promise.all(Array.from(new Set(keys), removeMediaFile));
}

export async function cleanupLocalMedia(usedKeys: ReadonlySet<string>, scope = getActiveUserScope()) {
    const unused = (await mediaFiles.keys()).filter((key) => {
        const [, owner, suffix] = key.split(":", 3);
        return owner === scope && suffix !== undefined && !usedKeys.has(key);
    });
    await deleteLocalMedia(unused);
}
