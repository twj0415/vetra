import { openDB } from "idb";

export const KEY_RECORD_ID = "default";

export type RuntimeBrowserKeyRecord = {
    id: typeof KEY_RECORD_ID;
    privateKey: CryptoKey;
    publicKeyJwk: JsonWebKey;
    keyId: string;
    registered: boolean;
};

export type RuntimeBrowserKeyStore = {
    load(): Promise<RuntimeBrowserKeyRecord | undefined>;
    save(record: RuntimeBrowserKeyRecord): Promise<void>;
    clear(): Promise<void>;
};

export function createIndexedDbRuntimeKeyStore(): RuntimeBrowserKeyStore {
    const database = openDB("framefield-local-runtime", 1, {
        upgrade(db) {
            if (!db.objectStoreNames.contains("browser-keys")) db.createObjectStore("browser-keys");
        },
    });
    return {
        async load() {
            return (await (await database).get("browser-keys", KEY_RECORD_ID)) as RuntimeBrowserKeyRecord | undefined;
        },
        async save(record) {
            await (await database).put("browser-keys", record, KEY_RECORD_ID);
        },
        async clear() {
            await (await database).delete("browser-keys", KEY_RECORD_ID);
        },
    };
}
