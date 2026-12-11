import { beforeEach, expect, mock, test } from "bun:test";
import type { StateStorage } from "zustand/middleware";

class FakeApiError extends Error {
    status?: number;
    reason?: string;
    constructor(message: string, options: { status?: number; reason?: string } = {}) {
        super(message);
        this.name = "ApiError";
        this.status = options.status;
        this.reason = options.reason;
    }
}

type Record = {
    id: string; title: string; description: string; category: string; prompt: string; updatedAt: string; skillIds: string[];
    cover: { name: string; resourceId: string; mimeType: string; size: number };
    references: Array<{ name: string; resourceId: string; mimeType: string; size: number }>;
    creation: { mode: string; image: { model: string; count: number; options: Record<string, string> }; video: { model: string; count: number; options: Record<string, string> } };
};

let rows: Record[] = [], sequence = 0, uploads: string[] = [], failList: Error | undefined, failCreate: Error | undefined, createDelay = 0;

// 先加载真实模块再替换单个导出：在 mock factory 里 await import 同一个模块会死锁。
const resources = await import("../src/services/api/resources");
mock.module("../src/services/api/resources", () => ({
    ...resources,
    uploadResourceFile: async (file: File) => {
        uploads.push(file.name);
        return { id: `res-${++sequence}`, status: "ready", mimeType: file.type, size: file.size };
    },
}));
mock.module("@/lib/canvas/canvas-file-upload", () => ({ readUploadImageSize: async () => ({ width: 10, height: 10 }) }));
mock.module("@/services/api/inspirations", () => ({
    listInspirations: async () => { if (failList) { const error = failList; failList = undefined; throw error; } return { inspirations: [...rows] }; },
    createInspiration: async (payload: Omit<Record, "id" | "updatedAt">) => {
        if (createDelay) await new Promise(resolve => setTimeout(resolve, createDelay));
        if (failCreate) { const error = failCreate; failCreate = undefined; throw error; }
        const row = { ...payload, id: `id-${++sequence}`, updatedAt: new Date(Date.now() + sequence).toISOString() } as Record;
        rows = [row, ...rows]; return { inspiration: row };
    },
    updateInspiration: async (id: string, payload: Omit<Record, "id" | "updatedAt">) => {
        const index = rows.findIndex(row => row.id === id);
        if (index < 0) throw new FakeApiError("灵感作品不存在或已被删除", { status: 404 });
        const row = { ...payload, id, updatedAt: new Date(Date.now() + sequence).toISOString() } as Record;
        rows = [row, ...rows.filter(value => value.id !== id)]; return { inspiration: row };
    },
    deleteInspiration: async (id: string) => {
        if (!rows.some(row => row.id === id)) throw new FakeApiError("灵感作品不存在或已被删除", { status: 404 });
        rows = rows.filter(row => row.id !== id); return { id };
    },
}));

const { normalizeInspiration, uploadInspirationImage } = await import("../src/pages/create/inspiration-model");
type InspirationDraft = import("../src/pages/create/inspiration-model").InspirationDraft;
const { createInspirationRepository, migrateLegacyInspirations } = await import("../src/pages/create/inspiration-repository");
const { inspirationSkills, snapshotInspirationCreation, validateInspirationCreation, validateInspirationReferences } = await import("../src/pages/create/inspiration-creation");
const { defaultConfig } = await import("../src/stores/use-config-store");

const image = (name: string) => ({ name, resourceId: `res-${name}`, mimeType: "image/png", size: 100 });
const draft = (): InspirationDraft => ({
    title: "Logo 提案", description: "客户选稿", category: "Logo 设计", prompt: "生成四个不同方向的标志，按 2×2 排列。",
    cover: image("cover"), references: [], skillIds: [],
    creation: { mode: "text", image: { model: "", count: 1, options: {} }, video: { model: "", count: 1, options: {} } },
});
function memory(seed?: unknown) {
    let raw: string | null = seed === undefined ? null : JSON.stringify(seed), fail = false;
    const storage: StateStorage = {
        getItem: () => raw,
        setItem: (_: string, value: string) => { if (fail) throw new Error("存储已满"); raw = value; },
        removeItem: () => { raw = null; },
    };
    return { storage, raw: () => raw, fail: (value: boolean) => { fail = value; } };
}
beforeEach(() => { rows = []; sequence = 0; uploads = []; failList = undefined; failCreate = undefined; createDelay = 0; });

test("作品参数白名单排除凭据和额外字段", () => {
    const value = draft();
    value.creation.image.options = { size: "1:1", apiKey: "secret" };
    const normalized = normalizeInspiration({ ...value, secret: "hidden" } as unknown as InspirationDraft);
    expect(normalized.references).toEqual([]);
    expect(normalized.creation.image.options).toEqual({ size: "1:1" });
    expect(JSON.stringify(normalized)).not.toContain("secret");
    value.cover.name = "changed.png";
    expect(normalized.cover.name).toBe("cover");
    expect(() => normalizeInspiration({ ...draft(), title: " " })).toThrow("名称");
    expect(() => normalizeInspiration({ ...draft(), references: Array(5).fill(draft().cover) })).toThrow("4 张");
});

test("图片必须是已保存到工作区的资源引用", () => {
    expect(() => normalizeInspiration({ ...draft(), cover: { name: "cover.png", resourceId: "", mimeType: "", size: 0 } })).toThrow("重新上传");
    expect(() => normalizeInspiration({ ...draft(), cover: { name: "cover.png", resourceId: "res-a", mimeType: "image/png", size: 0 } })).toThrow("重新上传");
});

test("灵感图片上传不设置固定 20 MB 上限", async () => {
    const file = new File([new Uint8Array(20 * 1024 * 1024 + 1)], "large.png", { type: "image/png" });
    const uploaded = await uploadInspirationImage(file);
    expect(uploaded.size).toBe(file.size);
    expect(uploads).toEqual(["large.png"]);
    expect(normalizeInspiration({ ...draft(), cover: uploaded }).cover.size).toBe(file.size);
});

test("封面标记不补入参考图，也不改变参考图顺序", () => {
    const cover = image("cover"), second = image("second");
    expect(normalizeInspiration({ ...draft(), cover, references: [second] }).references).toEqual([second]);
    expect(normalizeInspiration({ ...draft(), cover, references: [cover, second] }).references).toEqual([cover, second]);
    expect(normalizeInspiration({ ...draft(), cover: second, references: [cover, second] }).references).toEqual([cover, second]);
    expect(normalizeInspiration({ ...draft(), cover, references: [] }).references).toEqual([]);
});

test("作品增改删写入服务端，连续写入不会丢失另一件作品", async () => {
    createDelay = 1;
    const repo = createInspirationRepository(() => {});
    await Promise.all([repo.save(draft()), repo.save({ ...draft(), title: "海报" })]);
    const items = await repo.list();
    expect(items).toHaveLength(2);
    await repo.save({ ...draft(), title: "更新后的提案" }, items[0].id);
    expect((await repo.list()).find(item => item.id === items[0].id)?.title).toBe("更新后的提案");
    await repo.remove(items[0].id);
    expect(await repo.list()).toHaveLength(1);
    await expect(repo.save(draft(), items[0].id)).rejects.toThrow("已被删除");
});

test("写入失败向上传递，数据保留且后续写入可以恢复", async () => {
    const repo = createInspirationRepository(() => {});
    await repo.save(draft());
    failCreate = new Error("网络中断");
    await expect(repo.save({ ...draft(), title: "失败的作品" })).rejects.toThrow("网络中断");
    expect(rows).toHaveLength(1);
    expect(await repo.save({ ...draft(), title: "重试成功" })).toHaveLength(2);
});

// bun 1.4 的 `expect(...).rejects` 在等待期间还有未触发的定时器时会卡住，这里手动取拒绝原因。
async function rejectionOf(promise: Promise<unknown>) {
    try { await promise; } catch (error) { return error instanceof Error ? error.message : String(error); }
    return "";
}

test("账号切换后不再继续写入", async () => {
    let active = true;
    createDelay = 5;
    const repo = createInspirationRepository(() => { if (!active) throw new Error("工作区已切换"); });
    const pending = repo.save(draft());
    await new Promise(resolve => setTimeout(resolve, 0));
    active = false;
    expect(await rejectionOf(pending)).toBe("工作区已切换");
    expect(rows).toHaveLength(1);
});

const legacyItem = (title: string) => ({
    id: "legacy", title, description: "", category: "海报设计", prompt: "旧提示词",
    cover: { name: `${title}-cover.png`, data: "data:image/png;base64,YQ==" },
    references: [{ name: `${title}-ref.png`, data: "data:image/png;base64,Yg==" }],
    creation: { mode: "image", image: { model: "m", count: 1, options: {} }, video: { model: "", count: 1, options: {} } }, skillIds: [],
});

test("浏览器旧作品逐件迁移到数据库，全部成功后清掉本地键", async () => {
    const cache = memory([legacyItem("第一件"), legacyItem("第二件")]);
    expect(await migrateLegacyInspirations(cache.storage, () => {})).toBe(2);
    expect(uploads).toEqual(["第一件-ref.png", "第一件-cover.png", "第二件-ref.png", "第二件-cover.png"]);
    expect(rows.map(row => row.title).sort()).toEqual(["第一件", "第二件"]);
    expect(rows[0].cover.resourceId).toMatch(/^res-/);
    expect(cache.raw()).toBeNull();
});

test("迁移中途失败时保留剩余旧数据，重试不会重复导入", async () => {
    const cache = memory([legacyItem("第一件"), legacyItem("第二件")]);
    failCreate = new Error("后端暂不可用");
    await expect(migrateLegacyInspirations(cache.storage, () => {})).rejects.toThrow("后端暂不可用");
    expect(rows).toHaveLength(0);
    expect(JSON.parse(cache.raw()!)).toHaveLength(2);
    expect(await migrateLegacyInspirations(cache.storage, () => {})).toBe(2);
    expect(rows.map(row => row.title).sort()).toEqual(["第一件", "第二件"]);
    expect(cache.raw()).toBeNull();
});

test("旧数据损坏时既不导入也不删除", async () => {
    const cache = memory("not-json");
    const raw = cache.raw();
    expect(await migrateLegacyInspirations(cache.storage, () => {})).toBe(0);
    expect(cache.raw()).toBe(raw);
});

test("关联已有技能时使用当前版本，缺失或停用时明确失败", () => {
    const skill = { skillId: "design", skillName: "设计", status: 1, versionId: "v2", version: "2", contentHash: "b".repeat(64) };
    expect(inspirationSkills(["design"], [skill as never])[0].versionId).toBe("v2");
    expect(() => inspirationSkills(["design"], [{ ...skill, disabled: true } as never])).toThrow("不可用");
    expect(() => inspirationSkills(["missing"], [skill as never])).toThrow("不可用");
});

test("失效模型、过时视频参数及超限参考图不能静默进入草稿", () => {
    const model = "dreamina-seedance-2-5-260628";
    const config = { ...defaultConfig, channels: [{ id: "custom", models: [model], modelProfiles: [{ model, protocol: "volcengine-ark-video" }] }] } as never;
    const settings = draft().creation;
    settings.mode = "video"; settings.video.model = `custom::${model}`;
    settings.video.options = { videoSeconds: "999", size: "16:9", vquality: "720p" };
    expect(() => validateInspirationCreation(config, settings)).toThrow("参数");
    const normalized = snapshotInspirationCreation(config, settings);
    expect(() => validateInspirationCreation(config, normalized)).not.toThrow();
    expect(() => validateInspirationReferences(config, normalized, Array(31).fill(100))).toThrow("参考图");
    normalized.video.model = "missing::model";
    expect(() => validateInspirationCreation(config, normalized)).toThrow("当前创作模型不可用");
});
