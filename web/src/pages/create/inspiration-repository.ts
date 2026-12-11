import type { StateStorage } from "zustand/middleware";
import { ApiError } from "@/services/api/request";
import { createInspiration, deleteInspiration, listInspirations, updateInspiration } from "@/services/api/inspirations";
import { legacyImageFile, normalizeInspiration, uploadInspirationImage, type Inspiration, type InspirationDraft } from "./inspiration-model";
import { STORAGE_KEYS } from "@/constants/storage-keys";

let writes: Promise<unknown> = Promise.resolve();

const DELETED_MESSAGE = "作品已被删除，请重新读取";

function isMissing(error: unknown) {
    if (!(error instanceof ApiError)) return false;
    return error.status === 404 || error.reason === "not_found";
}

/**
 * 灵感作品以服务端数据库为准。写入确认后才返回新列表；失败不污染下一次写入队列。
 * assertActive 在每次等待之后调用，账号切换后不再继续写。
 */
export function createInspirationRepository(assertActive: () => void) {
    const read = async (): Promise<Inspiration[]> => {
        assertActive();
        const { inspirations } = await listInspirations();
        assertActive();
        return inspirations;
    };
    const mutate = (change: () => Promise<void>) => {
        const pending = writes.catch(() => {}).then(async () => {
            await change(); assertActive();
            return read();
        });
        writes = pending;
        return pending;
    };
    return {
        list: async () => { await writes.catch(() => {}); return read(); },
        save: (draft: InspirationDraft, id?: string) => {
            const payload = normalizeInspiration(draft);
            return mutate(async () => {
                if (!id) { await createInspiration(payload); return; }
                try { await updateInspiration(id, payload); }
                catch (error) { throw isMissing(error) ? new Error(DELETED_MESSAGE) : error; }
            });
        },
        remove: (id: string) => mutate(async () => {
            try { await deleteInspiration(id); }
            catch (error) { throw isMissing(error) ? new Error(DELETED_MESSAGE) : error; }
        }),
    };
}

type LegacyImage = { name?: string; data?: string };
type LegacyItem = {
    title?: string; description?: string; category?: string; prompt?: string;
    cover?: LegacyImage; references?: LegacyImage[]; skillIds?: string[];
    creation?: InspirationDraft["creation"];
};

/**
 * 把浏览器里已有的灵感作品搬进数据库：逐张上传图片，再按原字段建作品。
 * 每条作品成功后立刻把剩余条目写回旧键，中途失败不会重复导入，也不会丢掉旧数据。
 * 全部完成后才删除旧键；后端不可用时旧数据原样保留，下次打开继续迁移。
 */
export async function migrateLegacyInspirations(storage: StateStorage, assertActive: () => void): Promise<number> {
    const raw = await storage.getItem(STORAGE_KEYS.creationInspirationsLegacy);
    assertActive();
    if (!raw) return 0;
    let items: LegacyItem[];
    try {
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return 0;
        items = parsed as LegacyItem[];
    } catch {
        // 旧数据已损坏时保持原样，既不导入也不删除，交给用户自行决定。
        return 0;
    }
    let migrated = 0;
    for (const item of items) {
        assertActive();
        const draft = await legacyDraft(item);
        await createInspiration(draft);
        migrated += 1;
        const remaining = items.slice(migrated);
        assertActive();
        if (remaining.length) await storage.setItem(STORAGE_KEYS.creationInspirationsLegacy, JSON.stringify(remaining));
    }
    if (migrated > 0) await storage.removeItem(STORAGE_KEYS.creationInspirationsLegacy);
    return migrated;
}

async function legacyDraft(item: LegacyItem): Promise<InspirationDraft> {
    const creation: InspirationDraft["creation"] = item.creation && typeof item.creation === "object"
        ? item.creation
        : { mode: "image", image: { model: "", count: 1, options: {} }, video: { model: "", count: 1, options: {} } };
    const images = await Promise.all((item.references || []).map(async image => uploadInspirationImage(legacyImageFile({ name: String(image?.name || ""), data: String(image?.data || "") }))));
    const coverImage = item.cover?.data ? await uploadInspirationImage(legacyImageFile({ name: String(item.cover.name || ""), data: String(item.cover.data) })) : images[0];
    if (!coverImage) throw new Error("旧作品缺少参考图，无法迁移");
    return normalizeInspiration({
        title: String(item.title || ""), description: String(item.description || ""), category: String(item.category || ""),
        cover: coverImage, references: images, prompt: String(item.prompt || ""),
        creation, skillIds: Array.isArray(item.skillIds) ? item.skillIds.map(String) : [],
    });
}
