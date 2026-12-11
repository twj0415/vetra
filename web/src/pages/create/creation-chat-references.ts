import { canvasResourceMentionToken, type CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { resourceIdFromStorageKey, resourceStorageKey } from "@/services/api/resources";
import type { AssistantAttachment, AssistantSkillSelection } from "@/services/api/agent-assistant";
import type { Skill } from "@/services/api/skills";
import { buildSkillMentionReferences } from "@/services/skill-runtime";
import { assistantSkillMessageParts, type AssistantSkillMessagePart } from "@/lib/assistant-skill-mentions";

export function creationChatReferences(attachments: AssistantAttachment[], skills: Skill[], selected: AssistantSkillSelection[] = []): CanvasResourceReference[] {
    const references: CanvasResourceReference[] = attachments.map(item => ({
        id: `attachment:${item.resourceId}`, nodeId: "", assetId: item.assetId,
        kind: item.kind === "file" ? "text" : item.kind, label: item.name, title: item.name,
        storageKey: resourceStorageKey(item.resourceId), active: true,
        resourceMetadata: { mimeType: item.mimeType, bytes: item.bytes, width: item.width, height: item.height, durationMs: item.durationMs },
        mentionToken: item.assetId ? `@[asset:${item.assetId}]` : `@[attachment:${item.resourceId}]`,
    }));
    return [...references, ...buildSkillMentionReferences(skills, selected)];
}

export function preservesCreationMentionTokens(before: string, after: string): boolean {
    const tokens = (value: string) => [...value.matchAll(/@\[[^\]]+\]/g)].map(match => match[0]);
    return JSON.stringify(tokens(before)) === JSON.stringify(tokens(after));
}

export function creationReferenceAttachment(reference: CanvasResourceReference): AssistantAttachment {
    if (!["image", "video", "audio", "text"].includes(reference.kind)) throw new Error("请选择已保存的图片、视频、音频或文件");
    const resourceId = resourceIdFromStorageKey(reference.storageKey || reference.text);
    if (!resourceId) throw new Error("素材文件尚未保存到工作区，请先从电脑导入");
    if (reference.kind !== "text" && !reference.resourceMetadata) throw new Error("素材文件信息不完整，请重新选择素材");
    return { resourceId, ...(reference.assetId ? { assetId: reference.assetId } : {}), kind: reference.kind === "text" ? "file" : reference.kind as AssistantAttachment["kind"],
        name: reference.title || reference.label, mimeType: reference.resourceMetadata?.mimeType || "text/plain", bytes: reference.resourceMetadata?.bytes ?? 0,
        ...(reference.resourceMetadata?.width && reference.resourceMetadata?.height ? { width: reference.resourceMetadata.width, height: reference.resourceMetadata.height } : {}),
        ...(reference.resourceMetadata?.durationMs !== undefined ? { durationMs: reference.resourceMetadata.durationMs } : {}), purpose: "analysis" };
}

export function removeCreationChatReference(text: string, reference: CanvasResourceReference) {
    return text.split(canvasResourceMentionToken(reference)).join("");
}

export function displayCreationChatText(text: string, attachments: AssistantAttachment[], skills: AssistantSkillSelection[] = []) {
    const references = creationChatReferences(attachments, [], skills);
    return references.reduce((value, reference) => value.split(canvasResourceMentionToken(reference)).join(`@${reference.title}`), text)
        .replace(/@\[skill:[^\]]+\]/g, "@技能");
}

function creationMessageBody(text: string, attachments: AssistantAttachment[]) {
    const tokens = new Set(attachments.flatMap(item => [`@[attachment:${item.resourceId}]`, ...(item.assetId ? [`@[asset:${item.assetId}]`] : [])]));
    const withoutTokens = text.replace(/@\[(?:asset|attachment):[^\]]+\]/g, token => tokens.has(token) ? "" : token);
    // Direct generation stores resolved names instead of the editor's reference tokens.
    const names = [...new Set(attachments.map(item => item.name).filter(Boolean))].sort((a, b) => b.length - a.length)
        .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const visible = names.length ? withoutTokens.replace(new RegExp(`(^|[^\\p{L}\\p{N}_@])@(?:${names.join("|")})(?=$|[^\\p{L}\\p{N}_])`, "gu"), "$1") : withoutTokens;
    return visible.trim();
}

export function displayCreationMessageText(text: string, attachments: AssistantAttachment[], skills: AssistantSkillSelection[] = []) {
    return displayCreationChatText(creationMessageBody(text, attachments), [], skills);
}

export type CreationMessagePart = AssistantSkillMessagePart;

export function creationMessageParts(text: string, attachments: AssistantAttachment[], skills: AssistantSkillSelection[] = []): CreationMessagePart[] {
    return assistantSkillMessageParts(creationMessageBody(text, attachments), skills);
}

export function validateCreationChatMentions(text: string, attachments: AssistantAttachment[], skills: AssistantSkillSelection[]) {
    const tokens = new Set(creationChatReferences(attachments, [], skills).map(canvasResourceMentionToken));
    for (const [token] of text.matchAll(/@\[(?:skill|asset|attachment):[^\]]+\]/g)) {
        if (!tokens.has(token)) throw new Error("引用内容已失效，请移除后重新选择素材或技能");
    }
}
