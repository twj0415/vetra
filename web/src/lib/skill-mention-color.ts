const SKILL_MENTION_COLORS = ["#8b5cf6", "#0ea5e9", "#14b8a6", "#f59e0b", "#ec4899", "#84cc16", "#f97316", "#06b6d4"];

export function skillMentionColor(skillId: string) {
    let hash = 0;
    for (const character of skillId) hash = (hash * 31 + character.charCodeAt(0)) | 0;
    return SKILL_MENTION_COLORS[Math.abs(hash) % SKILL_MENTION_COLORS.length];
}
