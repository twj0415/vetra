import { App, Button, Dropdown } from "antd";

import { Boxes, Clapperboard, Megaphone, MoreHorizontal, Palette, Pencil, Plus, Puzzle, ShoppingBag, Upload } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { CollectionCount, CollectionPage, CollectionSearch, FilterChips, type FilterChipOption } from "@/components/layout/collection-page";
import { CollectionToolbar } from "@/components/layout/collection-toolbar";
import { PaginationBar, WorkspacePage } from "@/components/layout/workspace-page";
import { WorkspaceErrorState, WorkspaceLoadingState, WorkspaceState } from "@/components/layout/workspace-state";
import { appConfirm } from "@/components/ui/product/app-modal";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { fallbackSkillCategories } from "@/pages/skills/skill-catalog";
import { ExpandableSearch } from "@/components/layout/expandable-search";
import { SkillDetailModal } from "@/pages/skills/skill-detail-drawer";
import { SkillEditorDrawer } from "@/pages/skills/skill-editor-drawer";
import { SkillInstallModal } from "@/pages/skills/skill-install-modal";
import { copySkill, deleteSkill, getSkill, listSkillLibrary, setSkillDisabled, syncSkill, type Skill, type SkillCategory } from "@/services/api/skills";
import { filterSkillLibrary, type SkillLibraryFilter } from "@/lib/skill-library";
import { useSkillFavoritesStore } from "@/stores/use-skill-favorites-store";
import { SkillFavoriteButton } from "@/components/skills/skill-favorite-button";
import "./skills-page.css";
import { getErrorMessage } from "@/lib/errors";

const categoryIcons: Record<string, LucideIcon> = {
    drama: Clapperboard,
    ecommerce: ShoppingBag,
    creative: Palette,
    social: Megaphone,
    others: Puzzle,
};
const categoryIconOf = (value: string) => categoryIcons[value] ?? Boxes;

const scopeChips: readonly FilterChipOption<SkillLibraryFilter>[] = [
    { value: "all", label: "全部" },
    { value: "favorites", label: "常用" },
];

export default function SkillsPage() {
    return <SkillLibrary />;
}

export function SkillLibrary({ embedded = false, onSelect, selectedIds = [], selectionDisabled = false, onOverlayChange }: {
    embedded?: boolean; onSelect?: (skill: Skill) => void; selectedIds?: string[]; selectionDisabled?: boolean; onOverlayChange?: (open: boolean) => void;
}) {
    const { message, modal } = App.useApp();
    const [search, setSearch] = useState("");
    const debouncedSearch = useDebouncedValue(search, 250);
    const [tag, setTag] = useState("all");
    const [libraryFilter, setLibraryFilter] = useState<SkillLibraryFilter>("all");
    const favorites = useSkillFavoritesStore(state => state.favorites);
    const scope = useSkillFavoritesStore(state => state.scope);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [skills, setSkills] = useState<Skill[]>([]);
    const [categories, setCategories] = useState<SkillCategory[]>(fallbackSkillCategories);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState("");
    const [reloadKey, setReloadKey] = useState(0);
    const [activeSkill, setActiveSkill] = useState<Skill | null>(null);
    const [detailLoading, setDetailLoading] = useState(false);
    const [updatingSkillId, setUpdatingSkillId] = useState<string | null>(null);
    const [editorOpen, setEditorOpen] = useState(false);
    const [installOpen, setInstallOpen] = useState(false);
    const [editingSkill, setEditingSkill] = useState<Skill | null>(null);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const overlayOpen = Boolean(activeSkill || installOpen || editorOpen || deleteOpen);
    useEffect(() => { onOverlayChange?.(overlayOpen); }, [overlayOpen, onOverlayChange]);
    useEffect(() => () => onOverlayChange?.(false), [onOverlayChange]);

    const reload = useCallback(() => setReloadKey((value) => value + 1), []);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setLoadError("");
        setSkills([]);
        Promise.all([listSkillLibrary(), useSkillFavoritesStore.getState().load()])
            .then(([result]) => {
                if (cancelled) return;
                setSkills(result.skills);
                if (result.categories.length) setCategories(result.categories);
            })
            .catch((error) => {
                if (cancelled) return;
                setSkills([]);
                setLoadError(getErrorMessage(error, "技能加载失败"));
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [reloadKey, scope]);

    const filtered = useMemo(() => filterSkillLibrary(skills, libraryFilter, debouncedSearch, tag, favorites), [skills, libraryFilter, debouncedSearch, tag, favorites]);
    const total = filtered.length;
    const lastPage = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(page, lastPage);
    const visibleSkills = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
    useEffect(() => { if (!loading && page > lastPage) setPage(lastPage); }, [loading, page, lastPage]);
    useEffect(() => { setPage(1); }, [favorites, scope]);

    const filtersActive = Boolean(search || tag !== "all" || libraryFilter !== "all");
    const resetFilters = useCallback(() => { setSearch(""); setTag("all"); setLibraryFilter("all"); setPage(1); }, []);
    const categoryChips = useMemo<FilterChipOption<string>[]>(() => [{ value: "all", label: "全部分类" }, ...categories.map((category) => ({ value: category.value, label: category.label }))], [categories]);

    const openSkill = async (skill: Skill) => {
        setActiveSkill(skill);
        setDetailLoading(true);
        try {
            const result = await getSkill(skill.skillId);
            setActiveSkill(result.skill);
            patchSkill(result.skill);
        } catch (error) {
            message.error(getErrorMessage(error, "技能详情加载失败"));
            setActiveSkill(null);
        } finally {
            setDetailLoading(false);
        }
    };

    const openEditor = async (skill?: Skill) => {
        if (!skill) {
            setEditingSkill(null);
            setEditorOpen(true);
            return;
        }
        try {
            const result = skill.instruction ? { skill } : await getSkill(skill.skillId);
            setActiveSkill(null);
            setEditingSkill(result.skill);
            setEditorOpen(true);
        } catch (error) {
            message.error(getErrorMessage(error, "技能读取失败"));
        }
    };

    const patchSkill = (next: Skill) => {
        setSkills((items) => items.map((item) => item.skillId === next.skillId ? { ...item, ...next, instruction: next.instruction || item.instruction } : item));
        setActiveSkill((current) => current?.skillId === next.skillId ? { ...current, ...next, instruction: next.instruction || current.instruction } : current);
    };

    const updateGitHubSkill = async (skill: Skill) => {
        if (updatingSkillId) return;
        setUpdatingSkillId(skill.skillId);
        try {
            const result = await syncSkill(skill.skillId);
            patchSkill(result.skill);
            reload();
            message.success(result.skill.versionId === skill.versionId ? "已是最新版本" : "技能已更新到本地");
        } catch (error) {
            message.error(getErrorMessage(error, "技能更新失败"));
        } finally { setUpdatingSkillId(null); }
    };

    const confirmDelete = (skill: Skill) => {
        setDeleteOpen(true);
        appConfirm(modal, {
            afterClose: () => setDeleteOpen(false),
            title: `删除“${skill.skillName}”？`,
            content: "删除后将移除本地技能及其文件，无法撤销。",
            okText: "删除技能",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: async () => {
                try {
                    await deleteSkill(skill.skillId);
                    setActiveSkill(null);
                    message.success("技能已删除");
                    reload();
                } catch (error) {
                    message.error(getErrorMessage(error, "技能删除失败"));
                    throw error;
                }
            },
        });
    };

    const results = (
        <div className={embedded ? "creation-skill-library-results" : undefined} aria-label="技能列表" aria-busy={loading}>
            {loading && !skills.length ? <WorkspaceLoadingState label="正在加载技能" /> : loadError ? <WorkspaceErrorState compact description={loadError} onRetry={reload} /> : visibleSkills.length ? (
                <div className="vetra-skills-grid">
                    {visibleSkills.map((skill) => <SkillCard key={skill.skillId} skill={skill} embedded={embedded} onOpen={() => void openSkill(skill)} onEdit={() => void openEditor(skill)} onDelete={() => confirmDelete(skill)} onCopy={() => { void copySkill(skill.skillId).then(result => { setActiveSkill(result.skill); reload(); }).catch(error => message.error(getErrorMessage(error, "复制技能失败"))); }} onToggle={() => { void setSkillDisabled(skill.skillId, !skill.disabled).then(() => reload()).catch(error => message.error(getErrorMessage(error, "修改技能状态失败"))); }} onSelect={onSelect ? () => onSelect(skill) : undefined} selected={selectedIds.includes(skill.skillId)} selectionDisabled={selectionDisabled} />)}
                </div>
            ) : (
                <WorkspaceState
                    compact
                    className="min-h-[188px]"
                    icon="skills"
                    title={libraryFilter === "favorites" && !search && tag === "all" ? "还没有常用技能" : filtersActive ? "没有找到匹配技能" : "还没有本地技能"}
                    description={libraryFilter === "favorites" ? "加入常用后，助手可按需使用；也可以从全部技能中引用到当前任务。" : filtersActive ? "换个关键词或分类试试。" : "从 GitHub、Markdown 或 ZIP 导入，也可以新建技能。"}
                    action={filtersActive
                        ? <Button onClick={resetFilters}>清除筛选</Button>
                        : <Button type="primary" icon={<Plus className="size-4" />} onClick={() => setInstallOpen(true)}>导入技能</Button>}
                />
            )}
        </div>
    );

    const pagination = loadError ? null : (
        <PaginationBar
            alwaysShow={embedded}
            current={currentPage}
            pageSize={pageSize}
            total={total}
            itemLabel="个技能"
            pageSizeOptions={[20, 40, 80]}
            onChange={(nextPage, nextPageSize) => { setPage(nextPageSize !== pageSize ? 1 : nextPage); setPageSize(nextPageSize); }}
        />
    );

    const overlays = (
        <>
            <SkillDetailModal skill={activeSkill} loading={detailLoading} updating={activeSkill?.skillId === updatingSkillId} categories={categories} onClose={() => setActiveSkill(null)} onEdit={(skill) => void openEditor(skill)} onUpdate={(skill) => void updateGitHubSkill(skill)} />
            <SkillInstallModal open={installOpen} onClose={() => setInstallOpen(false)} onInstalled={(skill) => { setInstallOpen(false); resetFilters(); setActiveSkill(skill); reload(); }} />
            <SkillEditorDrawer open={editorOpen} skill={editingSkill} onClose={() => setEditorOpen(false)} onSaved={(skill) => { setEditorOpen(false); setEditingSkill(null); resetFilters(); setActiveSkill(skill); reload(); }} />
        </>
    );

    if (embedded) {
        return (
            <>
                <WorkspacePage className="vetra-skills-page" fluid scroll={false}>
                    <div className="creation-skill-library-toolbar">
                        <div className="vetra-skills-categories creation-skill-library-filters" role="group" aria-label="技能筛选">
                            <button type="button" aria-pressed={libraryFilter === "all"} onClick={() => { setLibraryFilter("all"); setPage(1); }}>全部</button>
                            <button type="button" aria-pressed={libraryFilter === "favorites"} onClick={() => { setLibraryFilter("favorites"); setPage(1); }}>常用</button>
                            <span className="creation-skill-library-filter-separator" aria-hidden="true" />
                            {[{ value: "all", label: "全部" }, ...categories].map(category => <button key={category.value} type="button" aria-pressed={tag === category.value} onClick={() => { setTag(category.value); setPage(1); }}>{category.label}</button>)}
                        </div>
                        <div className="creation-skill-library-actions"><ExpandableSearch value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder="搜索技能" /><Button aria-label="导入技能" className="creation-skill-library-action" icon={<Upload className="size-4" />} onClick={() => setInstallOpen(true)}><span>导入技能</span></Button><Button aria-label="新建技能" className="creation-skill-library-action" icon={<Plus className="size-4" />} onClick={() => void openEditor()}><span>新建技能</span></Button></div>
                    </div>
                    {results}
                    {pagination ? <div className="creation-skill-library-pagination">{pagination}</div> : null}
                </WorkspacePage>
                {overlays}
            </>
        );
    }

    return (
        <>
            <CollectionPage
                className="skills-library-page"
                title="技能库"
                meta={<CollectionCount value={total} unit="个技能" />}
                actions={<>
                    <Button icon={<Upload className="size-4" />} onClick={() => setInstallOpen(true)}>导入技能</Button>
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={() => void openEditor()}>新建技能</Button>
                </>}
                toolbar={(
                    <CollectionToolbar active={filtersActive} onReset={resetFilters} label="技能筛选">
                        <FilterChips label="技能范围" value={libraryFilter} options={scopeChips} onChange={(value) => { setLibraryFilter(value); setPage(1); }} />
                        <span className="collection-toolbar-divider" aria-hidden="true" />
                        <FilterChips label="技能分类" value={tag} options={categoryChips} onChange={(value) => { setTag(value); setPage(1); }} />
                        <CollectionSearch value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder="搜索技能" />
                    </CollectionToolbar>
                )}
                footer={pagination}
            >
                {results}
            </CollectionPage>
            {overlays}
        </>
    );
}

function SkillCard({ skill, embedded, onOpen, onEdit, onDelete, onCopy, onToggle, onSelect, selected, selectionDisabled }: { skill: Skill; embedded?: boolean; onOpen: () => void; onEdit: () => void; onDelete: () => void; onCopy: () => void; onToggle: () => void; onSelect?: () => void; selected?: boolean; selectionDisabled?: boolean }) {
    const CategoryIcon = categoryIconOf(skill.tag);
    return <article className="vetra-skill-card">
        <div className="vetra-skill-card-heading">
            <span className="vetra-skill-icon" aria-hidden="true"><CategoryIcon /></span>
            <button type="button" className="vetra-skill-title" onClick={onOpen}><h3>{skill.skillName}</h3></button>
            <SkillFavoriteButton skill={skill} compact />
            {skill.isOwner ? <>
                <button type="button" aria-label={"编辑技能：" + skill.skillName} className="vetra-skill-icon-button" onClick={onEdit}><Pencil aria-hidden="true" /></button>
            </> : null}
            <Dropdown trigger={["click"]} classNames={{ root: "vetra-skill-menu" }} menu={{ items: [{ key: "copy", label: "复制为我的技能" }, { key: "toggle", label: skill.disabled ? "启用技能" : "停用技能" }, ...(skill.isOwner ? [{ key: "delete", label: "删除技能", danger: true }] : [])], onClick: ({ key }) => { if (key === "copy") onCopy(); else if (key === "toggle") onToggle(); else if (key === "delete") onDelete(); } }}><button type="button" aria-label={"技能操作：" + skill.skillName} className="vetra-skill-icon-button"><MoreHorizontal aria-hidden="true" /></button></Dropdown>
        </div>
        <button type="button" className="vetra-skill-description" onClick={onOpen}><p>{skill.description || "暂无技能简介"}</p></button>
        <span className="text-xs text-[var(--text-secondary)]">{skill.managedBy === "plugin" ? `插件配套 · ${skill.pluginId} ${skill.pluginVersion || ""} · 原版只读` : skill.managedBy === "system" ? "系统维护" : "用户维护"}{skill.disabled ? " · 已停用" : ""}</span>
        {onSelect ? <Button aria-label={`${embedded ? "使用技能" : "引用技能"} ${skill.skillName}`} disabled={selectionDisabled || selected || skill.status !== 1 || skill.disabled} onClick={onSelect}>{selected ? (embedded ? "已加入本次请求" : "已引用") : (embedded ? "用于本次请求" : "引用到对话")}</Button> : null}
    </article>;
}
