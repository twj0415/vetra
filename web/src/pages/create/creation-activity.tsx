import type { AgentLifecycleEvent, AgentToolCall, AssistantTurn } from "@/services/api/agent-assistant";
import type { AssistantProcessTool } from "@/components/assistant/assistant-process";
import { assistantResolvedFailureIds, isGenerationContextSubmit } from "@/lib/assistant-tool-resolution";

export type CreationActivity = { id: string; tool: string; state: "running" | "completed" | "failed" | "interrupted" };

export function updateCreationActivity(items: CreationActivity[], event: AgentLifecycleEvent): CreationActivity[] {
    if (!event.toolName || (event.phase !== "tool" && event.phase !== "tool_end")) return items;
    const state = event.phase === "tool" ? "running" : event.success === true ? "completed" : event.success === false ? "failed" : "interrupted";
    const id = event.toolCallId;
    if (id) {
        const existing = items.find(item => item.id === id);
        if (existing && existing.state !== "running" && state === "running") return items;
        return existing ? items.map(item => item.id === id ? { ...item, state } : item) : [...items, { id, tool: event.toolName, state }];
    }
    // Legacy hosts omit invocation identity; only match a uniquely active tool.
    const matches = items.filter(item => item.tool === event.toolName && item.state === "running");
    if (event.phase === "tool_end" && matches.length === 1) return items.map(item => item === matches[0] ? { ...item, state } : item);
    return [...items, { id: `observed-${items.length}`, tool: event.toolName, state }];
}

export function historyCreationActivities(calls: AgentToolCall[]): CreationActivity[] {
    return calls.map((call, index) => ({ id: call.toolCallId || `history-${index}`, tool: call.tool, state: call.isError ? "failed" : "completed" }));
}

/** 没有有序内容的轮次（旧宿主或旧记录）：运行中用实时生命周期，结束后用回执里的工具记录。 */
export function creationProcessTools(turn: AssistantTurn, live: { turnId: string; items: CreationActivity[] }): AssistantProcessTool[] {
    const items = live.turnId === turn.turnId && (live.items.length || !turn.toolCalls.length) ? live.items : historyCreationActivities(turn.toolCalls);
    return items.map(item => ({ id: item.id, toolName: item.tool, state: item.state }));
}

export function creationResolvedToolCallIds(turn: Pick<AssistantTurn, "toolCalls" | "contentParts" | "generationContext">): Set<string> {
    const accepted = Boolean(turn.generationContext);
    const resolved = assistantResolvedFailureIds(turn.toolCalls, accepted && turn.contentParts === undefined);
    if (accepted && turn.contentParts) {
        const lastSuccess = turn.contentParts.findLastIndex(part => part.type === "tool" && isGenerationContextSubmit(part.toolName) && part.state === "completed");
        for (const part of turn.contentParts.slice(0, Math.max(0, lastSuccess))) {
            if (part.type === "tool" && isGenerationContextSubmit(part.toolName) && part.state === "failed") resolved.add(part.toolCallId);
        }
    }
    return resolved;
}

/**
 * 宿主在调用模型前逐个读取附带的文件和图片（agent-host/attachment-content.mjs），读完才有第一帧内容。
 * 这段时间按附件列出“正在读取”；宿主回传的 host: 步骤一到，就以它的真实结果为准。
 */
function hostReadingParts(turn: AssistantTurn, running: boolean): NonNullable<AssistantTurn["contentParts"]> {
    if (!running || turn.contentParts?.length) return [];
    // 宿主先读附件、再展开选中的技能；首帧到达前按同一顺序列出，第一项显示“正在读取”。
    const files = (turn.attachments || []).filter(item => item.kind === "file" || item.kind === "image").map(item => ({ name: item.name, toolName: item.kind === "image" ? "host_image_read" : "host_document_read" }));
    const skills = (turn.skills || []).map(skill => ({ name: skill.skillName || "", toolName: "host_skill_load" }));
    return [...files, ...skills].slice(0, 1).map((item, index) => ({
        type: "tool" as const, id: `reading:${index}`, toolCallId: `reading:${index}`, toolName: item.toolName,
        ...(item.name ? { subject: `《${item.name}》` } : {}), state: "running" as const,
    }));
}

const ACTIVITY_RANK ={ pending: 0, running: 1, interrupted: 2, failed: 3, completed: 3 } as const;

/**
 * 有序内容按帧合并，可能落后于工具生命周期事件。运行中用实时活动补上内容快照里还没有的调用，
 * 并把已知更晚的状态（running → completed/failed）同步过去；结束后以回执内容为准。
 */
export function creationLiveParts(turn: AssistantTurn, live: { turnId: string; items: CreationActivity[] }, running: boolean): AssistantTurn["contentParts"] {
    const reading = hostReadingParts(turn, running);
    const parts = reading.length ? [...reading, ...turn.contentParts || []] : turn.contentParts;
    if (!parts || !running || live.turnId !== turn.turnId || !live.items.length) return parts;
    const byCall = new Map(live.items.map(item => [item.id, item]));
    const seen = new Set<string>();
    const merged = parts.map(part => {
        if (part.type !== "tool") return part;
        seen.add(part.toolCallId);
        const item = byCall.get(part.toolCallId);
 return item && ACTIVITY_RANK[item.state] > ACTIVITY_RANK[part.state] ? { ...part, state: item.state } : part;
    });
    const missing = live.items.filter(item => !seen.has(item.id));
    if (!missing.length) return merged;
    return [...merged, ...missing.map(item => ({ type: "tool" as const, id: `live:${item.id}`, toolCallId: item.id, toolName: item.tool, state: item.state }))];
}
