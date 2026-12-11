import type { AssistantSkillSelection } from "@/services/api/agent-assistant";

// Slash insertion uses the previous textarea value. Remove the replaced skill's
// token before committing that value, while leaving attachment mentions intact.
export function creationSkillText(text: string, selected: AssistantSkillSelection | null) {
    return text.replace(/@\[skill:([^\]]+)\]/g, (token, id: string) => id === selected?.skillId ? token : "");
}
