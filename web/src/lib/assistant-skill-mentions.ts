import type { AssistantSkillSelection } from "@/services/api/agent-assistant";

export type AssistantSkillMessagePart = { type: "text"; text: string } | { type: "skill"; skill: AssistantSkillSelection };

export function assistantSkillMessageParts(text: string, skills: AssistantSkillSelection[] = []): AssistantSkillMessagePart[] {
    const selected = new Map(skills.map(skill => [skill.skillId, skill]));
    const mentioned = new Set([...text.matchAll(/@\[skill:([^\]]+)\]/g)].map(match => match[1]));
    const parts: AssistantSkillMessagePart[] = [];
    // 单独保存的技能也显示在消息内，正文已有引用时保留原位置。
    for (const skill of skills) {
        if (mentioned.has(skill.skillId)) continue;
        parts.push({ type: "skill", skill }, { type: "text", text: " " });
    }
    let cursor = 0;
    for (const match of text.matchAll(/@\[skill:([^\]]+)\]/g)) {
        if (match.index > cursor) parts.push({ type: "text", text: text.slice(cursor, match.index) });
        const skill = selected.get(match[1]);
        parts.push(skill ? { type: "skill", skill } : { type: "text", text: "@技能" });
        cursor = match.index + match[0].length;
    }
    if (cursor < text.length) parts.push({ type: "text", text: text.slice(cursor) });
    return parts;
}
