import { useState } from "react";
import { AppDialog } from "@/components/ui/product/app-modal";
import { SkillLibrary } from "@/pages/skills";

export function CreationSkillLibrary({ open, onClose, onAfterClose }: {
    open: boolean; onClose: () => void; onAfterClose: () => void;
}) {
    const [childOpen, setChildOpen] = useState(false);
    return <AppDialog open={open} width={1040} busy={childOpen} className="creation-skill-library-modal" title="技能库" closeLabel="关闭技能库" onClose={onClose} afterClose={onAfterClose}>
        <section className="creation-skill-library" aria-label="技能库">
            <p className="creation-skill-library-hint">默认按任务自动匹配已启用的技能；回到输入框可指定一个技能，也可用 / 选择。收藏只影响查找顺序。</p>
            <SkillLibrary embedded onOverlayChange={setChildOpen} />
        </section>
    </AppDialog>;
}
