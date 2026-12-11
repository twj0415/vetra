import type { InspirationImageRef, InspirationPayload, InspirationRecord } from "@/services/api/inspirations";
import { uploadResourceFile } from "@/services/api/resources";
import { readUploadImageSize } from "@/lib/canvas/canvas-file-upload";
import { generationContextOptions } from "@/lib/generation-context-options";
import type { CapturedUserScope } from "@/lib/user-scope-guard";

/** 画面只保存资源引用；图片字节由后端资源存储管理，不再内联 base64。 */
export type InspirationImage = InspirationImageRef;
export type Inspiration = InspirationRecord;
export type InspirationDraft = InspirationPayload;
export const INSPIRATION_MODES = [
    { value: "text", label: "灵感共创" },
    { value: "image", label: "图像创作" },
    { value: "video", label: "视频创作" },
] as const;
export const INSPIRATION_CATEGORIES = ["Logo 设计", "海报设计", "品牌视觉", "产品效果图", "图片创意", "其他"];
export const INSPIRATION_IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";
const RESOURCE_ID = /^[A-Za-z0-9_-]{1,80}$/;

export function emptyInspirationImage(): InspirationImage {
    return { name: "", resourceId: "", mimeType: "", size: 0 };
}

export function sameInspirationImage(left: InspirationImage | undefined, right: InspirationImage | undefined) {
    return Boolean(left?.resourceId) && left?.resourceId === right?.resourceId;
}

function validImage(image: InspirationImage) {
    if (!image?.name || !RESOURCE_ID.test(image.resourceId || "")) throw new Error("参考图片还没有保存到工作区，请重新上传");
    if (!Number.isFinite(image.size) || image.size <= 0) throw new Error("参考图片信息不完整，请重新上传");
}

export function normalizeInspiration(draft: InspirationDraft): InspirationDraft {
    const title = draft.title.trim(), prompt = draft.prompt.trim();
    if (!title || title.length > 80) throw new Error("请填写 80 字以内的名称");
    if (!prompt || prompt.length > 20000) throw new Error("请填写 20000 字以内的提示词");
    if (draft.description.length > 240) throw new Error("概览不能超过 240 字");
    validImage(draft.cover);
    if (draft.references.length > 4) throw new Error("最多添加 4 张参考图");
    draft.references.forEach(validImage);
    if (!["text", "image", "video"].includes(draft.creation.mode)) throw new Error("请选择创作模式");
    for (const kind of ["image", "video"] as const) {
        const settings = draft.creation[kind];
        if (!Number.isInteger(settings.count) || settings.count < 1 || settings.count > (kind === "image" ? 15 : 1)) throw new Error("生成数量无效");
    }
    if (draft.skillIds.length > 4 || draft.skillIds.some(id => typeof id !== "string" || !id.trim())) throw new Error("请选择最多 4 个有效技能");
    const settings = (kind: "image" | "video") => ({ model: String(draft.creation[kind].model), count: draft.creation[kind].count, options: generationContextOptions(draft.creation[kind].options) });
    const image = ({ name, resourceId, mimeType, size }: InspirationImage) => ({ name, resourceId, mimeType, size });
    return structuredClone({ title, prompt, description: draft.description.trim(), category: draft.category.trim() || "其他", cover: image(draft.cover), references: draft.references.map(image), creation: { mode: draft.creation.mode, image: settings("image"), video: settings("video") }, skillIds: [...new Set(draft.skillIds)] });
}

/**
 * 读入并立即上传一张参考图。先解码确认图片可用，再让后端落盘；
 * 返回值里的 mimeType / size 以资源记录为准，供模型参考图上限校验使用。
 */
export async function uploadInspirationImage(file: File, expected?: CapturedUserScope): Promise<InspirationImage> {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("请选择 PNG、JPEG 或 WebP 图片");
    if (!file.size) throw new Error("图片为空，请重新选择");
    let size: { width: number; height: number };
    try { size = await readUploadImageSize(file); }
    catch { throw new Error("图片无法解码，请更换文件"); }
    const resource = await uploadResourceFile(file, "image", { ...size, fileName: file.name, expectedScope: expected });
    if (!resource.id || resource.status !== "ready") throw new Error("图片还没有保存完成，请重试上传");
    return { name: file.name, resourceId: resource.id, mimeType: resource.mimeType || file.type, size: resource.size || file.size };
}

/** data URL 转回文件，仅用于把浏览器 IndexedDB 里的旧作品迁移到数据库。 */
export function legacyImageFile(image: { name: string; data: string }): File {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(image.data || "");
    if (!match) throw new Error("旧作品图片格式无法识别");
    const bytes = Uint8Array.from(atob(match[2]), char => char.charCodeAt(0));
    if (!bytes.length) throw new Error("旧作品图片为空");
    return new File([bytes], image.name || "image", { type: match[1] });
}
