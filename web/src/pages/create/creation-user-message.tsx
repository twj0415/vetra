import { AssistantSkillChip } from "@/components/assistant/assistant-skills";
import type { AssistantAttachment, AssistantSkillSelection } from "@/services/api/agent-assistant";
import { creationMessageParts } from "./creation-chat-references";

export function CreationUserMessage({ text, attachments = [], skills = [], supplement = false }: { text: string; attachments?: AssistantAttachment[]; skills?: AssistantSkillSelection[]; supplement?: boolean }) {
    const parts = creationMessageParts(text, attachments, skills);
    if (!parts.length) return null;
    const content = parts.map((part, index) => part.type === "skill" ? <AssistantSkillChip key={index} skill={part.skill} /> : part.text);
    return supplement ? <p>{content}</p> : <div className="creation-chat-user">{content}</div>;
}
