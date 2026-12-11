import { create } from "zustand";
import { getActiveUserScope, scopedStorageKey, subscribeUserScope } from "@/lib/user-scope";
import { assertUserScope, captureUserScope, userScopeMatches } from "@/lib/user-scope-guard";
import { getSkillFavorites, importSkillFavorites, setSkillFavorite } from "@/services/api/skills";
import type { SkillFavorites } from "@/lib/skill-library";
import { STORAGE_KEYS } from "@/constants/storage-keys";


let loading: { scope: ReturnType<typeof captureUserScope>; promise: Promise<void> } | null = null;

export const useSkillFavoritesStore = create<{
    scope: string;
    favorites: SkillFavorites;
    loaded: boolean;
    pending: Record<string, true>;
    load: () => Promise<void>;
    toggle: (skillId: string) => Promise<void>;
}>((set, get) => ({
    scope: getActiveUserScope(), favorites: {}, loaded: false, pending: {},
    load: async () => {
        const expected = captureUserScope();
        if (loading && userScopeMatches(loading.scope)) return loading.promise;
        const promise = (async () => {
            const key = scopedStorageKey(STORAGE_KEYS.skillFavorites);
            const legacy = typeof window === "undefined" ? null : window.localStorage.getItem(key);
            let result: { skillIds: string[] };
            if (legacy !== null) {
                let value: unknown;
                try { value = JSON.parse(legacy); } catch { throw new Error("旧常用技能记录无法读取，请检查本机存储"); }
                const ids = value && typeof value === "object" && !Array.isArray(value)
                    ? Object.entries(value).filter(([id, selected]) => id && selected === true).map(([id]) => id) : [];
                assertUserScope(expected);
                result = await importSkillFavorites(ids);
                assertUserScope(expected);
                window.localStorage.removeItem(key);
            } else result = await getSkillFavorites();
            assertUserScope(expected);
            set({ favorites: Object.fromEntries(result.skillIds.map(id => [id, true as const])), loaded: true });
        })();
        loading = { scope: expected, promise };
        try { await promise; } finally { if (loading?.promise === promise) loading = null; }
    },
    toggle: async skillId => {
        if (!skillId || get().pending[skillId]) return;
        const expected = captureUserScope();
        set({ pending: { ...get().pending, [skillId]: true } });
        try {
            await get().load();
            assertUserScope(expected);
            const enabled = !get().favorites[skillId];
            const result = await setSkillFavorite(skillId, enabled);
            assertUserScope(expected);
            const favorites = { ...get().favorites };
            if (result.enabled) favorites[skillId] = true;
            else delete favorites[skillId];
            set({ favorites });
        } finally {
            if (userScopeMatches(expected)) {
                const pending = { ...get().pending };
                delete pending[skillId];
                set({ pending });
            }
        }
    },
}));

subscribeUserScope(() => {
    useSkillFavoritesStore.setState({ scope: getActiveUserScope(), favorites: {}, loaded: false, pending: {} });
});
