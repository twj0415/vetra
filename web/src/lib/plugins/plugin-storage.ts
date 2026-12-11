import { localForageStorageForScope } from "@/lib/localforage-storage";
import type { PluginStorage } from "./plugin-types";
import { STORAGE_KEY_PREFIXES } from "@/constants/storage-keys";


export function pluginStorageFor(pluginId: string): PluginStorage {
    const storage = localForageStorageForScope();
    const keyFor = (key: string) => STORAGE_KEY_PREFIXES.pluginStorage + pluginId + ":" + key;
    return {
        get: async <T>(key: string) => {
            const value = await storage.getItem(keyFor(key));
            if (!value) return null;
            try {
                return JSON.parse(value) as T;
            } catch {
                return value as T;
            }
        },
        set: async <T>(key: string, value: T) => {
            const serialized = JSON.stringify(value);
            if (serialized === undefined) {
                await storage.removeItem(keyFor(key));
                return;
            }
            await storage.setItem(keyFor(key), serialized);
        },
        remove: async (key) => { await storage.removeItem(keyFor(key)); },
    };
}