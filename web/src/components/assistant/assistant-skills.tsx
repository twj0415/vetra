import type { CSSProperties } from "react";
import { X } from "lucide-react";
import { skillMentionColor } from "@/lib/skill-mention-color";
import type { AssistantSkillSelection } from "@/services/api/agent-assistant";
import "./assistant-skills.css";

export function AssistantSkillChip({ skill, showVersion = false, onRemove, disabled }: { skill: AssistantSkillSelection; showVersion?: boolean; onRemove?: () => void; disabled?: boolean }) {
    return <span className="assistant-skill-chip" style={{ "--assistant-skill-color": skillMentionColor(skill.skillId) } as CSSProperties} title={`${skill.skillName || "技能已不可识别"}${skill.version ? ` · ${skill.version}` : ""}`}>
        <span className="assistant-skill-icon" aria-hidden>✦</span><span className="assistant-skill-name">{skill.skillName || "技能已不可识别"}{showVersion && skill.version ? ` · ${skill.version}` : ""}</span>
        {onRemove ? <button type="button" disabled={disabled} aria-label={`移除技能 ${skill.skillName || "已选技能"}`} onClick={onRemove}><X size={12} aria-hidden /></button> : null}
    </span>;
}
