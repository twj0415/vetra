import { http } from "@/services/api/request";
import type { CreationInputSettings } from "@/services/assistant-attachments";

/** 灵感作品的一张画面；字节保存在资源存储里，这里只保留可校验的引用信息。 */
export type InspirationImageRef = {
    name: string;
    resourceId: string;
    mimeType: string;
    size: number;
};

export type InspirationRecord = {
    id: string;
    title: string;
    description: string;
    category: string;
    cover: InspirationImageRef;
    references: InspirationImageRef[];
    prompt: string;
    creation: CreationInputSettings;
    skillIds: string[];
    updatedAt: string;
};

/** 写入时不需要 id 和时间戳；mimeType / size 由后端按资源记录回填。 */
export type InspirationPayload = Omit<InspirationRecord, "id" | "updatedAt">;

export function listInspirations() {
    return http.get<{ inspirations: InspirationRecord[] }>("/inspirations");
}

export function createInspiration(payload: InspirationPayload) {
    return http.post<{ inspiration: InspirationRecord }>("/inspirations", payload);
}

export function updateInspiration(id: string, payload: InspirationPayload) {
    return http.put<{ inspiration: InspirationRecord }>(`/inspirations/${encodeURIComponent(id)}`, payload);
}

export function deleteInspiration(id: string) {
    return http.delete<{ id: string }>(`/inspirations/${encodeURIComponent(id)}`);
}
