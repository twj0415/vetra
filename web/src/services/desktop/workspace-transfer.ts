import localforage from "localforage";
import { STORAGE_KEYS, STORAGE_KEY_PREFIXES } from "@/constants/storage-keys";
import {
    APP_STATE_STORE_NAME, CANVAS_FOLDER_PENDING_STORE_NAME, DRAWING_DOCUMENTS_STORE_NAME,
    DRAWING_GENERATION_RENDERS_STORE_NAME, DRAWING_PREVIEWS_STORE_NAME,
    IMAGE_FILES_STORE_NAME, MEDIA_FILES_STORE_NAME, RESOURCE_BLOBS_STORE_NAME, RESOURCE_BLOB_META_STORE_NAME,
    localForageInstance,
} from "@/lib/localforage-storage";

type KeyStore = {
    getItem<T>(key: string): Promise<T | null>;
    setItem<T>(key: string, value: T): Promise<T>;
};

type CollectionRule = {
    store: () => KeyStore;
    owns: (key: string, scope: string) => boolean;
    archive?: boolean | ((key: string, scope: string, value: unknown) => boolean);
};

type EncodedValue = null | boolean | number | string
    | ["undefined"] | ["array", EncodedValue[]] | ["object", [string, EncodedValue][]]
    | ["blob", string, string] | ["file", string, string, string, number]
    | ["blob-chunks", string, string[]] | ["file-chunks", string, string[], string, number];
type TransferCollection = { name: string; count: number; checksum: string; payload: string };
type TransferSnapshot = { snapshotVersion: 1 | 2; sourceAppVersion: string; sourceScope: string; collections: TransferCollection[]; chunks?: Record<string, number> };
type Receipt = { snapshotId: string; committed: Record<string, string>; complete: boolean };
export type PendingTransfer = { snapshot: TransferSnapshot; receipt: Receipt };

const appState = () => localForageInstance(APP_STATE_STORE_NAME);
const archive = () => localforage.createInstance({ name: "vetra-workspace-transfer", storeName: "archived" });
const browserStore = (name: string, storeName: string) => {
    let instance: LocalForage | undefined;
    return () => instance ??= localforage.createInstance({ name, storeName });
};
const localSettings = (): KeyStore => ({
    async getItem<T>(key: string) { return window.localStorage.getItem(key) as T | null; },
    async setItem<T>(key: string, value: T) {
        if (typeof value !== "string") throw invalidTransfer();
        window.localStorage.setItem(key, value);
        return value;
    },
});

const scopedKey = (key: string, scope: string) => {
    const suffix = `:user:${scope}`;
    return key.endsWith(suffix) ? key.slice(0, -suffix.length) : "";
};
const scoped = (exact: readonly string[], prefixes: readonly string[] = []) => (key: string, scope: string) => {
    const name = scopedKey(key, scope);
    return exact.includes(name) || prefixes.some((prefix) => name.startsWith(prefix) && name.length > prefix.length);
};
const scopedObject = (key: string, scope: string) => key.startsWith(`${scope}:`) && key.length > scope.length + 1;
const resourceCacheKey = (key: string, scope: string) => {
    const suffix = key.slice(scope.length + 1);
    return key.startsWith(`${scope}:`) && /^[^:]+:file$/u.test(suffix);
};
const localMediaKey = (kind: readonly string[]) => (key: string, scope: string) => {
    const [prefix, owner, id] = key.split(":", 3);
    return kind.includes(prefix) && owner === scope && Boolean(id);
};
const rules: Record<string, CollectionRule> = Object.assign(Object.create(null), {
    images: { store: () => localForageInstance(IMAGE_FILES_STORE_NAME), owns: localMediaKey(["image", "generation-image"]) },
    media: { store: () => localForageInstance(MEDIA_FILES_STORE_NAME), owns: localMediaKey(["video", "audio", "file", "generation-video", "generation-audio"]) },
    // A cached blob may be the last copy if the workspace resource file is missing.
    "resource-cache-bytes": { store: () => localForageInstance(RESOURCE_BLOBS_STORE_NAME), owns: resourceCacheKey, archive: true },
    "resource-cache-meta": { store: () => localForageInstance(RESOURCE_BLOB_META_STORE_NAME), owns: resourceCacheKey, archive: true },
    "drawing-previews": { store: () => localForageInstance(DRAWING_PREVIEWS_STORE_NAME), owns: scopedObject },
    "drawing-renders": { store: () => localForageInstance(DRAWING_GENERATION_RENDERS_STORE_NAME), owns: scopedObject },
    drawings: { store: () => localForageInstance(DRAWING_DOCUMENTS_STORE_NAME), owns: scopedObject },
    "canvas-drafts": { store: appState, owns: scoped([STORAGE_KEYS.canvasSyncDraftIndex], [STORAGE_KEY_PREFIXES.canvasSyncDraft]) },
    "canvas-history": { store: appState, owns: scoped([STORAGE_KEYS.canvasHistory]) },
    "plugin-preferences": { store: appState, owns: scoped([STORAGE_KEYS.pluginStore]) },
    "asset-drafts": { store: appState, owns: scoped([STORAGE_KEYS.assetStore, STORAGE_KEYS.assetStoreDrafts, STORAGE_KEYS.assetFolders]), archive: true },
    "creation-drafts": { store: appState, owns: scoped([
        STORAGE_KEYS.creationConversations, STORAGE_KEYS.creationConversationDrafts,
        STORAGE_KEYS.creationConversationDraftIndex, STORAGE_KEYS.creationConversationTombstones,
    ], [`${STORAGE_KEYS.creationConversationDrafts}:`]),
        // The legacy list invokes server import on load. The draft index and tombstones are local state.
        archive: (key: string, scope: string) => scopedKey(key, scope) === STORAGE_KEYS.creationConversations },
    "director-drafts": { store: localSettings, owns: scoped([], ["director-scene-draft:"]) },
    inspirations: { store: appState, owns: scoped([STORAGE_KEYS.creationInspirationsLegacy]), archive: true },
    "assistant-drafts": { store: browserStore("vetra-assistant-input", "drafts"), owns: scopedObject,
        // Some pending phases can automatically dispatch a generation request when loaded.
        archive: (_key: string, _scope: string, value: unknown) => value === null || typeof value !== "object"
            || !("text" in value) || typeof value.text !== "string"
            || !("attachments" in value) || !Array.isArray(value.attachments)
            || !("skills" in value) || !Array.isArray(value.skills)
            || ("pendingGeneration" in value && value.pendingGeneration != null) },
    "folder-pending": { store: () => localForageInstance(CANVAS_FOLDER_PENDING_STORE_NAME), owns: (key: string, scope: string) => key === scope, archive: true },
    "legacy-folder-pending": { store: localSettings, owns: scoped([STORAGE_KEYS.canvasFolderPending, STORAGE_KEYS.canvasFolders]), archive: true },
    "creation-confirmations": { store: browserStore("vetra-creation-confirmation", "pending"), owns: scopedObject,
        archive: (_key: string, _scope: string, value: unknown) => typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 },
    "creation-retries": { store: browserStore("vetra-creation-confirmation", "retries"), owns: scopedObject,
        archive: (_key: string, _scope: string, value: unknown) => value === null || typeof value !== "object"
            || !("requestId" in value) || typeof value.requestId !== "string" || !value.requestId
            || !("conversationId" in value) || typeof value.conversationId !== "string" || !value.conversationId },
    "generation-receipts": { store: appState, owns: (key: string, scope: string) => scoped([], [`${STORAGE_KEY_PREFIXES.generationEffect}${scope}:`])(key, scope), archive: true },
    "canvas-journals": { store: appState, owns: scoped([], [STORAGE_KEY_PREFIXES.canvasDocumentJournal]), archive: true },
    "canvas-cache": { store: appState, owns: scoped([STORAGE_KEYS.canvasStore]), archive: true },
});

const invalidTransfer = () => new Error("工作区迁移快照无效，已保留原始数据");
const text = new TextEncoder();
const digestPattern = /^[a-f0-9]{64}$/u;
const chunkBytes = 4 * 1024 * 1024;
const maxChunks = 8192;
type ReadChunk = (digest: string) => Promise<Blob>;

async function checksum(value: string | ArrayBuffer) {
    const digest = await crypto.subtle.digest("SHA-256", typeof value === "string" ? text.encode(value) : value);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function encode(value: unknown, version: 1 | 2, depth = 0): Promise<EncodedValue> {
    if (depth > 96) throw invalidTransfer();
    if (value === null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
    if (value === undefined) return ["undefined"];
    if (value instanceof Blob) {
        if (version === 2) {
            if (value.size > chunkBytes * maxChunks) throw invalidTransfer();
            const chunks: string[] = [];
            for (let offset = 0; offset < value.size; offset += chunkBytes) {
                const part = value.slice(offset, offset + chunkBytes);
                const digest = await checksum(await part.arrayBuffer());
                chunks.push(digest);
            }
            return value instanceof File ? ["file-chunks", value.type, chunks, value.name, value.lastModified] : ["blob-chunks", value.type, chunks];
        }
        const bytes = new Uint8Array(await value.arrayBuffer());
        let binary = "";
        for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
        const base64 = btoa(binary);
        return value instanceof File ? ["file", value.type, base64, value.name, value.lastModified] : ["blob", value.type, base64];
    }
    if (Array.isArray(value)) {
        const values: EncodedValue[] = [];
        for (const item of value) values.push(await encode(item, version, depth + 1));
        return ["array", values];
    }
    if (typeof value === "object" && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
        const fields: [string, EncodedValue][] = [];
        for (const [key, item] of Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) {
            fields.push([key, await encode(item, version, depth + 1)]);
        }
        return ["object", fields];
    }
    throw invalidTransfer();
}

async function decode(value: unknown, version: 1 | 2, readChunk: ReadChunk, depth = 0): Promise<unknown> {
    if (depth > 96) throw invalidTransfer();
    if (value === null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
    if (!Array.isArray(value)) throw invalidTransfer();
    const [kind, content, data, name, lastModified] = value;
    if (kind === "undefined" && value.length === 1) return undefined;
    if (kind === "array" && value.length === 2 && Array.isArray(content)) {
        const values: unknown[] = [];
        for (const item of content) values.push(await decode(item, version, readChunk, depth + 1));
        return values;
    }
    if (kind === "object" && value.length === 2 && Array.isArray(content)) {
        const entries = new Map<string, unknown>();
        for (const field of content) {
            if (!Array.isArray(field) || field.length !== 2 || typeof field[0] !== "string" || entries.has(field[0])) throw invalidTransfer();
            entries.set(field[0], await decode(field[1], version, readChunk, depth + 1));
        }
        return Object.fromEntries(entries);
    }
    if (version === 1 && typeof content === "string" && typeof data === "string") {
        if (kind === "blob" && value.length === 3) return new Blob([decodeBytes(data)], { type: content });
        if (kind === "file" && value.length === 5 && typeof name === "string" && Number.isSafeInteger(lastModified)) {
            return new File([decodeBytes(data)], name, { type: content, lastModified });
        }
    }
    if (version === 2 && typeof content === "string" && Array.isArray(data) && data.length <= maxChunks) {
        const file = kind === "file-chunks" && value.length === 5 && typeof name === "string" && Number.isSafeInteger(lastModified);
        if (!file && !(kind === "blob-chunks" && value.length === 3)) throw invalidTransfer();
        const parts: Blob[] = [];
        const previous = new Map<string, Blob>();
        for (const [index, digest] of data.entries()) {
            if (typeof digest !== "string" || !digestPattern.test(digest)) throw invalidTransfer();
            const part = previous.get(digest) ?? await readChunk(digest);
            if (index < data.length - 1 && part.size !== chunkBytes) throw invalidTransfer();
            previous.set(digest, part);
            parts.push(part);
        }
        return file ? new File(parts, name, { type: content, lastModified }) : new Blob(parts, { type: content });
    }
    throw invalidTransfer();
}

function decodeBytes(value: string) {
    return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

export async function restoreWorkspaceTransfer(
    scope: string,
    pending: PendingTransfer,
    downloadChunk: (snapshotId: string, digest: string) => Promise<Blob>,
    commit: (snapshotId: string, collection: string, checksum: string, conflicts: number) => Promise<void>,
    signal: AbortSignal,
) {
    const { snapshot, receipt } = pending;
    const id = receipt.snapshotId;
    const version = snapshot.snapshotVersion;
    if ((version !== 1 && version !== 2) || snapshot.sourceScope !== scope || !digestPattern.test(id) || !snapshot.collections.length) throw invalidTransfer();
    const readChunk: ReadChunk = async (digest) => {
        signal.throwIfAborted();
        const size = snapshot.chunks?.[digest];
        if (!size || !Number.isSafeInteger(size) || size > chunkBytes || size < 1) throw invalidTransfer();
        const chunk = await downloadChunk(id, digest);
        if (!(chunk instanceof Blob) || chunk.size !== size || await checksum(await chunk.arrayBuffer()) !== digest) throw invalidTransfer();
        return chunk;
    };
    const seen = new Set<string>();
    const records = archive();
    for (const collection of snapshot.collections) {
        signal.throwIfAborted();
        const { name, count, payload, checksum: expected } = collection;
        const rule = rules[name];
        if (!rule || seen.has(name) || !digestPattern.test(expected) || await checksum(payload) !== expected) throw invalidTransfer();
        seen.add(name);
        const entries: unknown = JSON.parse(payload);
        if (!Array.isArray(entries) || entries.length !== count || count < 1) throw invalidTransfer();
        const keys = new Set<string>();
        for (const entry of entries) {
            if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string" || !rule.owns(entry[0], scope) || keys.has(entry[0])) throw invalidTransfer();
            keys.add(entry[0]);
        }
        if (receipt.committed[name] === expected) continue;
        const target = rule.store();
        let conflicts = 0;
        for (const [sourceKey, encoded] of entries) {
            signal.throwIfAborted();
            const value = await decode(encoded, version, readChunk);
            const archived = typeof rule.archive === "function" ? rule.archive(sourceKey, scope, value) : rule.archive;
            const expectedValue = JSON.stringify(encoded);
            const archiveKey = JSON.stringify([scope, id, name, sourceKey]);
            if (!archived) {
                const ok = await writeTransferValue(target, sourceKey, value, version, expectedValue);
                if (ok) continue;
                conflicts++;
            }
            if (!await writeTransferValue(records, archiveKey, value, version, expectedValue)) throw invalidTransfer();
        }
        signal.throwIfAborted();
        await commit(id, name, expected, conflicts);
    }
}

async function writeTransferValue(store: KeyStore, key: string, value: unknown, version: 1 | 2, expected: string) {
    const current = await store.getItem(key);
    if (current !== null) return JSON.stringify(await encode(current, version)) === expected;
    await store.setItem(key, value);
    const stored = await store.getItem(key);
    if (stored === null || JSON.stringify(await encode(stored, version)) !== expected) throw invalidTransfer();
    return true;
}
