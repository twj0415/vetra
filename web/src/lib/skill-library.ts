import type { Skill } from "@/services/api/skills";

export type SkillFavorites = Readonly<Record<string, true>>;
export type SkillLibraryFilter = "all" | "favorites";

export function selectCommonSkills(skills: Skill[], favorites: SkillFavorites) {
    return skills.filter(skill => skill.status === 1 && favorites[skill.skillId]);
}

export function sortSkillsFavoritesFirst(skills: Skill[], favorites: SkillFavorites) {
    return [...skills].sort((left, right) => Number(Boolean(favorites[right.skillId])) - Number(Boolean(favorites[left.skillId])));
}

export function filterSkillLibrary(skills: Skill[], filter: SkillLibraryFilter, query: string, tag: string, favorites: SkillFavorites) {
    const needle = query.trim().toLocaleLowerCase();
    return sortSkillsFavoritesFirst(skills.filter(skill => {
        if (filter === "favorites" && !favorites[skill.skillId]) return false;
        return (tag === "all" || tag === skill.tag) && (!needle || `${skill.skillName} ${skill.description}`.toLocaleLowerCase().includes(needle));
    }), favorites);
}
