import { App, Button, Spin, Tooltip } from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, ImagePlus, Pencil, Star, WandSparkles } from "lucide-react";
import { CreationInspirationEmpty, CreationInspirationSurface, CreationInspirationToolbar } from "@/components/creation/creation-inspiration-surface";
import { AppDialog } from "@/components/ui/product/app-modal";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { localForageStorageForScope } from "@/lib/localforage-storage";
import { assertUserScope, captureUserScope, userScopeMatches } from "@/lib/user-scope-guard";
import { listAvailableSkills, type Skill } from "@/services/api/skills";
import { resourceFileUrl, resourceStorageKey } from "@/services/api/resources";
import type { CreationInputSettings } from "@/services/assistant-attachments";
import { createInspirationRepository, migrateLegacyInspirations } from "./inspiration-repository";
import { InspirationEditorModal } from "./inspiration-editor-modal";
import { INSPIRATION_MODES, sameInspirationImage, type Inspiration, type InspirationImage } from "./inspiration-model";
import "./creation-inspiration-gallery.css";
import { getErrorMessage } from "@/lib/errors";

function Cover({ item }: { item: Inspiration }) {
    return <CachedResourceImage storageKey={resourceStorageKey(item.cover.resourceId)} src={resourceFileUrl(item.cover.resourceId)}
        alt={item.title} loading="lazy" fallback={<div className="inspiration-cover-failed">图片暂不可用</div>} />;
}

function InspirationThumb({ image, alt, eager }: { image: InspirationImage; alt: string; eager?: boolean }) {
    return <CachedResourceImage storageKey={resourceStorageKey(image.resourceId)} src={resourceFileUrl(image.resourceId)} alt={alt} eager={eager}
        fallback={<div className="inspiration-cover-failed">图片暂不可用</div>} />;
}

export function CreationInspirationGallery({ creation, disabled, hasDraft, connectionLost = false, onUse }: {
    creation: CreationInputSettings; disabled: boolean; hasDraft: boolean;
    /** 助手连接故障期间由页面统一提示；这里不再单独报读取失败，恢复后自动重读。 */
    connectionLost?: boolean;
    onUse: (item: Inspiration, referenceOnly: boolean) => Promise<string | void>;
}) {
    const { message } = App.useApp();
    const [expected] = useState(captureUserScope);
    const repository = useMemo(() => createInspirationRepository(() => assertUserScope(expected)), [expected]);
    // 旧作品的唯一来源是当前浏览器身份的本地键，只用于一次性迁移。
    const legacyStorage = useMemo(() => localForageStorageForScope(expected.userScope), [expected]);
    const alive = useRef(true);
    const [items, setItems] = useState<Inspiration[]>([]), [loaded, setLoaded] = useState(false), [error, setError] = useState("");
    const [search, setSearch] = useState(""), [category, setCategory] = useState("全部");
    const [modeFilter, setModeFilter] = useState<CreationInputSettings["mode"] | "all">("all");
    const [detail, setDetail] = useState<Inspiration | null>(null), [imageIndex, setImageIndex] = useState(0), [editing, setEditing] = useState<Inspiration | "new" | null>(null);
    const [deleting, setDeleting] = useState<Inspiration | null>(null), [replacement, setReplacement] = useState<Inspiration | null>(null);
    const [busy, setBusy] = useState(false), inFlight = useRef(false);
    const [skills, setSkills] = useState<Skill[]>([]), [skillsError, setSkillsError] = useState("");
    const current = () => alive.current && userScopeMatches(expected);
    const load = async () => {
        setError(""); setLoaded(false);
        try {
            const migrated = await migrateLegacyInspirations(legacyStorage, () => assertUserScope(expected));
            if (migrated && current()) void message.success(`已把 ${migrated} 件本地灵感作品迁移到工作区`);
            const next = await repository.list(); if (current()) { setItems(next); setLoaded(true); }
        }
        catch (cause) { if (current()) setError(getErrorMessage(cause, "灵感读取失败")); }
    };
    useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, [repository, legacyStorage]);
    const wasConnectionLost = useRef(false);
    useEffect(() => {
        if (connectionLost) { wasConnectionLost.current = true; return; }
        if (!wasConnectionLost.current) return;
        wasConnectionLost.current = false;
        if (error && !loaded) void load();
    }, [connectionLost]);
    const loadDeferred = connectionLost && Boolean(error) && !loaded;
    useEffect(() => {
        let active = true;
        void listAvailableSkills().then(result => { if (active && current()) { setSkills(result.skills.filter(skill => skill.status === 1 && !skill.disabled)); setSkillsError(""); } }).catch(() => { if (active && current()) setSkillsError("技能库暂不可用；可稍后编辑作品关联技能。"); });
        return () => { active = false; };
    }, [editing, expected]);
    const run = async (action: () => Promise<void>) => {
        if (inFlight.current) return;
        inFlight.current = true; setBusy(true); setError("");
        try { await action(); }
        catch (cause) { if (current()) setError(getErrorMessage(cause, "操作失败，请重试")); }
        finally { inFlight.current = false; if (current()) setBusy(false); }
    };
    const apply = (item: Inspiration, referenceOnly: boolean) => run(async () => {
        assertUserScope(expected); const notice = await onUse(item, referenceOnly);
        if (current()) { setDetail(null); setReplacement(null); if (notice) void message.info(notice); else void message.success(referenceOnly ? "已添加参考图" : "已填入创作草稿，可修改后再生成"); }
    });
    const setCover = (item: Inspiration, cover: InspirationImage) => run(async () => {
        const next = await repository.save({ ...item, cover }, item.id);
        if (current()) { setItems(next); setDetail(next.find(value => value.id === item.id) || null); void message.success("已设为作品封面"); }
    });
    const modeItems = items.filter(item => modeFilter === "all" || item.creation.mode === modeFilter);
    const categories = ["全部", ...new Set(modeItems.map(item => item.category))];
    const visible = modeItems.filter(item => (category === "全部" || item.category === category) && `${item.title} ${item.description} ${item.prompt}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
    const detailImages = detail?.references || [];
    const selectedImage = detailImages[Math.min(imageIndex, Math.max(0, detailImages.length - 1))];
    return <CreationInspirationSurface>
        <CreationInspirationToolbar mode={modeFilter} modes={[...INSPIRATION_MODES]} categories={categories} category={category} search={search} addDisabled={!loaded || busy} onMode={value => { setModeFilter(value as typeof modeFilter); setCategory("全部"); }} onCategory={setCategory} onSearch={setSearch} onAdd={() => setEditing("new")} />
        {loadDeferred ? <p role="status" className="creation-chat-hint">连接恢复后会自动读取灵感作品。</p>
            : error ? <p role="alert" className="creation-chat-error">{error}{!loaded ? <Button size="small" onClick={() => void load()}>重试读取</Button> : null}</p> : null}
        {!loaded && !error ? <div className="inspiration-empty"><Spin aria-label="正在读取灵感" /></div> : null}
        {loaded && !visible.length ? <CreationInspirationEmpty filtered={items.length > 0} /> : null}
        <div className="inspiration-grid">{visible.map(item => <article className="inspiration-card" key={item.id}>
            <button type="button" className="inspiration-card-open" aria-label={`查看灵感作品：${item.title}`} onClick={() => { setError(""); setImageIndex(0); setDetail(item); }}>
                <div className="inspiration-card-cover"><Cover item={item} /></div>
                <h3 className="inspiration-card-caption">{item.title}</h3>
            </button>
            <div className="inspiration-card-actions" aria-label={`${item.title} 操作`}>
                <Tooltip title="编辑" trigger={["hover", "focus"]}><button type="button" aria-label={`编辑 ${item.title}`} disabled={busy} onClick={() => setEditing(item)}><Pencil size={15} /></button></Tooltip>
                <Tooltip title="做同款" trigger={["hover", "focus"]}><button type="button" aria-label={`做同款 ${item.title}`} disabled={busy || disabled} onClick={() => hasDraft ? setReplacement(item) : void apply(item, false)}><WandSparkles size={15} /></button></Tooltip>
                <Tooltip title="用作参考图" trigger={["hover", "focus"]}><button type="button" aria-label={`用作参考图 ${item.title}`} disabled={busy || disabled} onClick={() => void apply(item, true)}><ImagePlus size={15} /></button></Tooltip>
            </div>
        </article>)}</div>
        {detail && selectedImage ? <AppDialog open title={detail.title} size="wide" busy={busy} onClose={() => setDetail(null)} extra={<Button type="text" aria-label="编辑这件作品" icon={<Pencil size={15} />} onClick={() => { setEditing(detail); setDetail(null); }} />}
            footer={<><Button disabled={busy || disabled} icon={<ImagePlus size={15} />} onClick={() => void apply(detail, true)}>用作参考图</Button><Button type="primary" disabled={busy || disabled} loading={busy} icon={<WandSparkles size={15} />} onClick={() => { if (hasDraft) { setReplacement(detail); setDetail(null); } else void apply(detail, false); }}>做同款</Button></>}>
            <div className="inspiration-detail">
                <div className="inspiration-detail-media">
                    <div className="inspiration-detail-image"><InspirationThumb image={selectedImage} alt={`参考图 ${imageIndex + 1}`} eager /><Tooltip title={sameInspirationImage(selectedImage, detail.cover) ? "当前封面" : "设为封面"} trigger={["hover", "focus"]}><button type="button" aria-label="将当前图片设为封面" aria-pressed={sameInspirationImage(selectedImage, detail.cover)} disabled={busy} onClick={() => void setCover(detail, selectedImage)}><Star size={17} fill={sameInspirationImage(selectedImage, detail.cover) ? "currentColor" : "none"} /></button></Tooltip></div>
                    {detailImages.length > 1 ? <div className="inspiration-detail-thumbnails" aria-label="参考图"><span>{imageIndex + 1} / {detailImages.length}</span>{detailImages.map((image, index) => <button type="button" key={`${image.resourceId}-${index}`} aria-label={`查看参考图 ${index + 1}`} aria-pressed={index === imageIndex} onClick={() => setImageIndex(index)}><InspirationThumb image={image} alt="" /></button>)}</div> : null}
                </div>
                <div className="inspiration-detail-content"><div className="inspiration-prompt-heading"><h3>提示词</h3><Button size="small" icon={<Copy size={13} />} onClick={() => { void navigator.clipboard.writeText(detail.prompt).then(() => message.success("提示词已复制")).catch(() => message.error("复制失败，请手动选择提示词复制")); }}>复制</Button></div><pre>{detail.prompt}</pre></div>
            </div>{error ? <p role="alert" className="creation-chat-error">{error}</p> : null}
        </AppDialog> : null}
        {editing ? <InspirationEditorModal key={typeof editing === "string" ? editing : editing.id} item={editing === "new" ? null : editing} initialCreation={creation} initialMode={modeFilter === "all" ? "image" : modeFilter} skills={skills} skillsError={skillsError} onClose={() => setEditing(null)} onDelete={() => { if (typeof editing !== "string") setDeleting(editing); setEditing(null); }} onSave={async draft => {
            const next = await repository.save(draft, editing === "new" ? undefined : editing.id);
            if (current()) { setItems(next); setCategory("全部"); if (modeFilter !== "all") setModeFilter(draft.creation.mode); setEditing(null); void message.success("作品已保存到工作区"); }
        }} /> : null}
        <AppDialog open={Boolean(deleting)} title="删除灵感作品" size="compact" busy={busy} onClose={() => setDeleting(null)} footer={<><Button disabled={busy} onClick={() => setDeleting(null)}>取消</Button><Button danger type="primary" loading={busy} onClick={() => void run(async () => { if (!deleting) return; const next = await repository.remove(deleting.id); if (current()) { setItems(next); setCategory("全部"); setDeleting(null); void message.success("灵感作品已删除"); } })}>删除</Button></>}><p>删除“{deleting?.title}”？关联技能、资产库素材和已经填入的草稿会保留。</p>{error ? <p role="alert" className="creation-chat-error">{error}</p> : null}</AppDialog>
        <AppDialog open={Boolean(replacement)} title="替换当前创作草稿？" size="compact" busy={busy} onClose={() => setReplacement(null)} footer={<><Button disabled={busy} onClick={() => setReplacement(null)}>取消</Button><Button type="primary" loading={busy} disabled={disabled} onClick={() => { if (replacement) void apply(replacement, false); }}>替换草稿</Button></>}><p>将切换到{INSPIRATION_MODES.find(mode => mode.value === replacement?.creation.mode)?.label}，用作品的提示词、参考图和关联技能替换当前输入。模型与参数沿用该模式下的当前设置。</p>{error ? <p role="alert" className="creation-chat-error">{error}</p> : null}</AppDialog>
    </CreationInspirationSurface>;
}
