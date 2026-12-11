import { Button } from "antd";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AssistantMessageAttachments } from "@/components/assistant/assistant-message-attachments";
import { getActiveUserScope, getActiveUserScopeEpoch, subscribeUserScope } from "@/lib/user-scope";
import { captureUserScope, userScopeMatches } from "@/lib/user-scope-guard";
import type { AssistantAttachment } from "@/services/api/agent-assistant";
import { getResource, resourceIdFromStorageKey } from "@/services/api/resources";
import { queryGenerationTask } from "@/services/api/task-center";
import { displayCreationMessageText } from "./creation-chat-references";

function taskReferenceAttachments(inputJson?: string): AssistantAttachment[] {
    let input: Record<string, unknown>;
    try { input = JSON.parse(inputJson || "{}"); } catch { return []; }
    if (!input || typeof input !== "object" || Array.isArray(input)) return [];
    const groups = [["referenceImages", "image"], ["referenceVideos", "video"], ["referenceAudios", "audio"]] as const;
    return groups.flatMap(([key, kind]) => {
        const values = input[key];
        if (!Array.isArray(values)) return [];
        return values.flatMap((value, index) => {
            if (!value || typeof value !== "object" || Array.isArray(value)) return [];
            const resourceId = typeof value.storageKey === "string" ? resourceIdFromStorageKey(value.storageKey) : "";
            if (!resourceId) return [];
            return [{ resourceId, kind, name: typeof value.name === "string" && value.name ? value.name : `参考${kind === "image" ? "图片" : kind === "video" ? "视频" : "音频"} ${index + 1}`, mimeType: typeof value.type === "string" ? value.type : "",
                bytes: typeof value.bytes === "number" && Number.isFinite(value.bytes) ? value.bytes : 0,
                ...(typeof value.width === "number" && typeof value.height === "number" ? { width: value.width, height: value.height } : {}), purpose: "analysis" as const }];
        });
    });
}

export function CreationReferenceMessage({ references, taskId, prompt }: { references: string[]; taskId?: string; prompt: string }) {
    const accountIdentity = useSyncExternalStore(subscribeUserScope, () => JSON.stringify([getActiveUserScope(), getActiveUserScopeEpoch()]), () => "");
    const key = JSON.stringify([accountIdentity, references, taskId]);
    const ids = useMemo(() => [...new Set(references)], [JSON.stringify(references)]);
    const [loaded, setLoaded] = useState<{ key: string; attachments: AssistantAttachment[]; failed: boolean } | null>(null);
    const [retry, setRetry] = useState(0);
    useEffect(() => {
        if (!ids.length) return;
        let active = true;
        const expected = captureUserScope(), controller = new AbortController();
        const load = async () => {
            const task = taskId ? await queryGenerationTask(taskId, { expectedScope: expected, signal: controller.signal }).catch(() => undefined) : undefined;
            if (!active || !userScopeMatches(expected)) return;
            const snapshot = taskReferenceAttachments(task?.inputJson);
            let failed = false;
            const attachments = await Promise.all(ids.map(async (resourceId, index): Promise<AssistantAttachment> => {
                const saved = snapshot.find(item => item.resourceId === resourceId);
                if (saved) return saved;
                try {
                    const resource = await getResource(resourceId, { expectedScope: expected, signal: controller.signal });
                    if (resource.status !== "ready" || !["image", "video", "audio", "file"].includes(resource.kind)) throw new Error("资源暂不可用");
                    return { resourceId, kind: resource.kind as AssistantAttachment["kind"], name: `参考${resource.kind === "image" ? "图片" : resource.kind === "video" ? "视频" : resource.kind === "audio" ? "音频" : "文件"} ${index + 1}`, mimeType: resource.mimeType, bytes: resource.size,
                        ...(resource.kind === "image" ? { width: resource.width, height: resource.height } : {}), purpose: "analysis" };
                } catch {
                    failed = true;
                    return { resourceId, kind: "file", name: `参考素材 ${index + 1}`, mimeType: "", bytes: 0, purpose: "analysis" };
                }
            }));
            if (active && userScopeMatches(expected)) setLoaded({ key, attachments, failed });
        };
        void load();
        return () => { active = false; controller.abort(); };
    }, [key, ids, taskId, retry]);
    const current = loaded?.key === key ? loaded : null;
    const text = !ids.length || current ? displayCreationMessageText(prompt, current?.attachments || []) : "";
    return <>{current ? <AssistantMessageAttachments attachments={current.attachments} /> : ids.length ? <span className="creation-generation-caption" role="status">正在读取 {ids.length} 个参考附件…</span> : null}{text ? <div className="creation-chat-user">{text}</div> : null}{current?.failed ? <span className="creation-generation-caption" role="status">部分参考附件暂不可用<Button size="small" type="text" onClick={() => setRetry(value => value + 1)}>重新读取</Button></span> : null}</>;
}
