import { App, Button, Input, Radio, Select, Tooltip } from "antd";
import { useState } from "react";
import { Plus, Star, Trash2, X } from "lucide-react";
import { AppDialog } from "@/components/ui/product/app-modal";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { resourceFileUrl, resourceStorageKey } from "@/services/api/resources";
import type { Skill } from "@/services/api/skills";
import type { CreationInputSettings } from "@/services/assistant-attachments";
import { INSPIRATION_CATEGORIES, INSPIRATION_IMAGE_ACCEPT, INSPIRATION_MODES, emptyInspirationImage, sameInspirationImage, uploadInspirationImage, type Inspiration, type InspirationDraft, type InspirationImage } from "./inspiration-model";
import { getErrorMessage } from "@/lib/errors";

export function InspirationEditorModal({ item, initialCreation, initialMode, skills, skillsError, onClose, onSave, onDelete }: {
    item: Inspiration | null; initialCreation: CreationInputSettings; initialMode: CreationInputSettings["mode"]; skills: Skill[]; skillsError: string;
    onClose: () => void; onSave: (draft: InspirationDraft) => Promise<void>; onDelete: () => void;
}) {
    const { message } = App.useApp();
    const [draft, setDraft] = useState<InspirationDraft>(() => item ? structuredClone(item) : {
        title: "", description: "", category: "Logo 设计", cover: emptyInspirationImage(), references: [], prompt: "", creation: { ...structuredClone(initialCreation), mode: initialMode }, skillIds: [],
    });
    const [busy, setBusy] = useState(false);
    const patch = (value: Partial<InspirationDraft>) => setDraft(previous => ({ ...previous, ...value }));
    const pick = async (files: File[]) => {
        if (!files.length || busy) return;
        setBusy(true);
        try {
            if (draft.references.length + files.length > 4) throw new Error("最多添加 4 张参考图");
            // 选图即上传：作品只存资源引用，保存时不再重复传输图片。
            const images: InspirationImage[] = [];
            for (const file of files) images.push(await uploadInspirationImage(file));
            setDraft(previous => ({ ...previous, cover: previous.references.length ? previous.cover : images[0], references: [...previous.references, ...images] }));
        } catch (cause) { void message.error(getErrorMessage(cause, "图片读取失败")); }
        finally { setBusy(false); }
    };
    const remove = (index: number) => {
        const references = draft.references.filter((_, position) => position !== index);
        patch({ references, cover: references.some(image => sameInspirationImage(image, draft.cover)) ? draft.cover : references[0] || emptyInspirationImage() });
    };
    const save = async () => {
        if (busy) return;
        setBusy(true);
        try {
            if (!draft.references.length) throw new Error("请至少添加一张参考图");
            await onSave(draft);
        } catch (cause) { void message.error(getErrorMessage(cause, "保存失败，请重试")); }
        finally { setBusy(false); }
    };
    return <AppDialog open title={item ? "编辑灵感作品" : "添加灵感作品"} size="wide" busy={busy} onClose={onClose}
        footer={<>{item ? <Button className="inspiration-delete" danger type="text" disabled={busy} icon={<Trash2 size={15} />} onClick={onDelete}>删除作品</Button> : null}<Button disabled={busy} onClick={onClose}>取消</Button><Button type="primary" loading={busy} onClick={() => void save()}>保存作品</Button></>}>
        <div className="inspiration-editor">
            <div className="inspiration-editor-media">
                <span className="inspiration-field-label">参考图 <span>{draft.references.length}/4</span></span>
                <div className="inspiration-reference-list">{draft.references.map((image, index) => {
                    const isCover = sameInspirationImage(image, draft.cover);
                    return <div key={index} className="inspiration-reference">
                        <CachedResourceImage storageKey={resourceStorageKey(image.resourceId)} src={resourceFileUrl(image.resourceId)} alt={`参考图 ${index + 1}`} eager fallback={<div className="inspiration-cover-failed">图片暂不可用</div>} />
                        {isCover ? <span className="inspiration-cover-label">封面</span> : null}
                        <Tooltip title={isCover ? "当前封面" : "设为封面"} trigger={["hover", "focus"]}><button type="button" className="inspiration-cover-toggle" aria-label={`将参考图 ${index + 1} 设为封面`} aria-pressed={isCover} disabled={busy} onClick={() => patch({ cover: image })}><Star size={15} fill={isCover ? "currentColor" : "none"} /></button></Tooltip>
                        <Tooltip title="移除参考图" trigger={["hover", "focus"]}><button type="button" className="inspiration-reference-remove" aria-label={`移除参考图 ${index + 1}`} disabled={busy} onClick={() => remove(index)}><X size={14} /></button></Tooltip>
                    </div>;
                })}</div>
                <label className="inspiration-file-button"><Plus size={16} />添加参考图<input aria-label="选择创作参考图" type="file" accept={INSPIRATION_IMAGE_ACCEPT} multiple disabled={busy || draft.references.length >= 4} onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ""; void pick(files); }} /></label>
                <p className="inspiration-muted">第一张默认作为封面，点击星标可更换。<br />支持 PNG、JPEG、WebP。</p>
            </div>
            <div className="inspiration-editor-fields">
                <label className="inspiration-field">名称<Input value={draft.title} maxLength={80} disabled={busy} onChange={event => patch({ title: event.target.value })} placeholder="例如：品牌 Logo 多方案提案" /></label>
                <div className="inspiration-field"><span id="inspiration-editor-mode-label">创作模式</span><Radio.Group className="inspiration-editor-mode" aria-labelledby="inspiration-editor-mode-label" optionType="button" value={draft.creation.mode} disabled={busy} options={[...INSPIRATION_MODES]} onChange={event => patch({ creation: { ...draft.creation, mode: event.target.value } })} /><span className="inspiration-muted">做同款时进入所选模式，模型与参数沿用创作页设置。</span></div>
                <div className="inspiration-field"><label htmlFor="inspiration-category">分类</label><Select id="inspiration-category" value={draft.category} disabled={busy} options={INSPIRATION_CATEGORIES.map(value => ({ value, label: value }))} onChange={category => patch({ category })} /></div>
                <label className="inspiration-field">提示词<Input.TextArea aria-label="提示词" value={draft.prompt} rows={9} maxLength={20000} showCount disabled={busy} onChange={event => patch({ prompt: event.target.value })} placeholder="写下可复用的完整提示词；做同款后仍可自由编辑" /></label>
                <label className="inspiration-field">概览<Input.TextArea value={draft.description} maxLength={240} rows={2} disabled={busy} onChange={event => patch({ description: event.target.value })} placeholder="简短描述用途和效果（可选）" /></label>
                <div className="inspiration-field"><label htmlFor="inspiration-skills">关联技能（可选）</label><Select id="inspiration-skills" mode="multiple" maxCount={4} value={draft.skillIds} disabled={busy || Boolean(skillsError)} placeholder="复用现有技能库，也可以不关联" options={skills.map(skill => ({ value: skill.skillId, label: skill.skillName }))} onChange={skillIds => patch({ skillIds })} />{skillsError ? <span className="inspiration-muted">{skillsError}</span> : null}</div>
            </div>
        </div>
    </AppDialog>;
}
