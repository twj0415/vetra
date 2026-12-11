import { App, Button, Tooltip } from "antd";
import { Star } from "lucide-react";
import type { Skill } from "@/services/api/skills";
import { useSkillFavoritesStore } from "@/stores/use-skill-favorites-store";
import { getErrorMessage } from "@/lib/errors";

export function SkillFavoriteButton({ skill, compact = false }: { skill: Skill; compact?: boolean }) {
    const { message } = App.useApp();
    const favorite = useSkillFavoritesStore(state => Boolean(state.favorites[skill.skillId]));
    const pending = useSkillFavoritesStore(state => Boolean(state.pending[skill.skillId]));
    const label = favorite ? "移出常用" : "加入常用";
    const icon = <Star aria-hidden size={16} fill={favorite ? "currentColor" : "none"} />;
    const toggle = async () => {
        try { await useSkillFavoritesStore.getState().toggle(skill.skillId); }
        catch (cause) { message.error(getErrorMessage(cause, "常用技能未保存，请重试")); }
    };
    return <Tooltip title={label}>{compact
        ? <button type="button" className="vetra-skill-icon-button" aria-label={`${label}：${skill.skillName}`} aria-pressed={favorite} aria-busy={pending} disabled={pending} onClick={toggle}>{icon}</button>
        : <Button aria-label={`${label}：${skill.skillName}`} aria-pressed={favorite} icon={icon} loading={pending} onClick={toggle}>{favorite ? "已加入常用" : "加入常用"}</Button>}
    </Tooltip>;
}
