import { expect, test } from "bun:test";
import { filterSkillLibrary, selectCommonSkills } from "../src/lib/skill-library";
import { getActiveUserScope, scopedStorageKey, setActiveUserScope } from "../src/lib/user-scope";
import { useSkillFavoritesStore } from "../src/stores/use-skill-favorites-store";
import { apiClient } from "../src/services/api/request";
import { listSkillLibrary, type Skill } from "../src/services/api/skills";
import { STORAGE_KEYS } from "@/constants/storage-keys";

const skill = (id: string, sourceType = "markdown", tag = "drama"): Skill => ({ skillId: id, skillName: id, description: `用途 ${id}`, sourceType, tag, status: 1, isOwner: sourceType !== "builtin", versionId: "v1", version: "1", contentHash: "hash", fileCount: 1, totalBytes: 1, createdAt: "", updatedAt: "" });

test("skill library filters common skills across sources and sorts before pagination", () => {
    const skills = [skill("system", "builtin"), ...Array.from({ length: 25 }, (_, index) => skill(`own-${index}`)), skill("last", "github", "creative")];
    const favorites = { last: true, system: true } as const;
    expect(filterSkillLibrary(skills, "all", "", "all", favorites).slice(0, 2).map(item => item.skillId)).toEqual(["system", "last"]);
    expect(filterSkillLibrary(skills, "favorites", "用途 last", "creative", favorites).map(item => item.skillId)).toEqual(["last"]);
    expect(filterSkillLibrary(skills, "favorites", "", "all", {}).length).toBe(0);
    expect(selectCommonSkills(skills, favorites).map(item => item.skillId)).toEqual(["system", "last"]);
    expect(selectCommonSkills(skills, {})).toEqual([]);
    expect(selectCommonSkills([...skills, { ...skill("disabled"), status: 0 }], { ...favorites, disabled: true, missing: true }).map(item => item.skillId)).toEqual(["system", "last"]);
});

test("skill favorites persist on server and failed writes do not report success", async () => {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window"), previousScope = getActiveUserScope();
    const original = apiClient.request;
    const values = new Map<string, string>();
    const saved = new Map<string, Set<string>>();
    let failWrite = false;
    let imports = 0;
    Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        removeItem: (key: string) => { values.delete(key); },
    } } });
    apiClient.request = (async (config: { url: string; method: string; data?: { enabled?: boolean; skillIds?: string[] } }) => {
        const scope = getActiveUserScope(), ids = saved.get(scope) || new Set<string>();
        saved.set(scope, ids);
        if (config.url === "/skills/favorites/import") {
            imports += 1;
            for (const id of config.data?.skillIds || []) ids.add(id);
        } else if (config.method === "put") {
            if (failWrite) throw Error("常用技能未保存");
            const id = decodeURIComponent(config.url.split("/")[2]);
            if (config.data?.enabled) ids.add(id); else ids.delete(id);
            return { data: { code: 0, data: { enabled: Boolean(config.data?.enabled) }, msg: "ok" }, status: 200, headers: {} };
        }
        return { data: { code: 0, data: { skillIds: [...ids] }, msg: "ok" }, status: 200, headers: {} };
    }) as typeof apiClient.request;
    try {
        setActiveUserScope("favorite-account-a");
        values.set(scopedStorageKey(STORAGE_KEYS.skillFavorites), JSON.stringify({ system: true }));
        await useSkillFavoritesStore.getState().load();
        expect(useSkillFavoritesStore.getState().favorites).toEqual({ system: true });
        expect(values.has(scopedStorageKey(STORAGE_KEYS.skillFavorites))).toBe(false);
        setActiveUserScope("favorite-account-b");
        expect(useSkillFavoritesStore.getState().favorites).toEqual({});
        await useSkillFavoritesStore.getState().toggle("own");
        setActiveUserScope("favorite-account-a");
        await useSkillFavoritesStore.getState().load();
        expect(useSkillFavoritesStore.getState().favorites).toEqual({ system: true });
        failWrite = true;
        await expect(useSkillFavoritesStore.getState().toggle("other")).rejects.toThrow("常用技能未保存");
        expect(useSkillFavoritesStore.getState().favorites).toEqual({ system: true });
        expect(useSkillFavoritesStore.getState().pending).toEqual({});
        failWrite = false;
        await useSkillFavoritesStore.getState().toggle("system");
        expect(useSkillFavoritesStore.getState().favorites).toEqual({});
        await useSkillFavoritesStore.getState().load();
        expect(useSkillFavoritesStore.getState().favorites).toEqual({});
        expect(imports).toBe(1);
    } finally {
        apiClient.request = original;
        setActiveUserScope(previousScope);
        if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
        else Reflect.deleteProperty(globalThis, "window");
    }
});

test("late favorites responses cannot overwrite another account", async () => {
    const original = apiClient.request, previousScope = getActiveUserScope();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    apiClient.request = (async () => {
        await gate;
        return { data: { code: 0, data: { skillIds: ["old-account"] }, msg: "ok" }, status: 200, headers: {} };
    }) as typeof apiClient.request;
    try {
        setActiveUserScope("favorite-late-a");
        const pending = useSkillFavoritesStore.getState().load();
        setActiveUserScope("favorite-late-b");
        release();
        await expect(pending).rejects.toThrow("账号已切换");
        expect(useSkillFavoritesStore.getState().favorites).toEqual({});
    } finally { apiClient.request = original; setActiveUserScope(previousScope); }
});

test("skill library loads later pages before applying favorite order", async () => {
    const original = apiClient.request;
    const urls: string[] = [];
    apiClient.request = (async (config: { url: string }) => {
        urls.push(config.url);
        const page = new URL(config.url, "http://fixture").searchParams.get("page");
        const data = { skills: [skill(page === "1" ? "first" : "last")], categories: [], hasMore: page === "1" };
        return { data: { code: 0, data, msg: "ok" }, status: 200, headers: {} };
    }) as typeof apiClient.request;
    try {
        const result = await listSkillLibrary();
        expect(urls).toEqual(["/skills?page=1&pageSize=80", "/skills?page=2&pageSize=80"]);
        expect(filterSkillLibrary(result.skills, "all", "", "all", { last: true })[0].skillId).toBe("last");
    } finally { apiClient.request = original; }
});

test("skill library abandons pagination when the account changes", async () => {
    const original = apiClient.request, previousScope = getActiveUserScope();
    let calls = 0;
    setActiveUserScope("library-a");
    apiClient.request = (async () => {
        calls += 1;
        setActiveUserScope("library-b");
        return { data: { code: 0, data: { skills: [skill("a")], categories: [], hasMore: true }, msg: "ok" }, status: 200, headers: {} };
    }) as typeof apiClient.request;
    try {
        await expect(listSkillLibrary()).rejects.toThrow("账号已切换");
        expect(calls).toBe(1);
    } finally { apiClient.request = original; setActiveUserScope(previousScope); }
});
