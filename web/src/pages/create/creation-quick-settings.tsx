import { Button, Popover, Switch } from "antd";
import { Settings2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useCreationPreferencesStore } from "@/stores/use-creation-preferences-store";

export function CreationQuickSettings() {
    const [open, setOpen] = useState(false);
    const id = useId();
    const trigger = useRef<HTMLButtonElement>(null);
    const showInspiration = useCreationPreferencesStore((state) => state.preferences.showInspiration !== false);
    const rememberShowInspiration = useCreationPreferencesStore((state) => state.rememberShowInspiration);
    const showContextUsage = useCreationPreferencesStore((state) => state.preferences.showContextUsage !== false);
    const rememberShowContextUsage = useCreationPreferencesStore((state) => state.rememberShowContextUsage);
    const showModelCallHealth = useCreationPreferencesStore((state) => state.preferences.showModelCallHealth !== false);
    const rememberShowModelCallHealth = useCreationPreferencesStore((state) => state.rememberShowModelCallHealth);
    useEffect(() => {
        if (!open) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "Escape" || document.querySelector(".ant-select-dropdown:not(.ant-select-dropdown-hidden)")) return;
            event.preventDefault();
            setOpen(false);
            trigger.current?.focus();
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, [open]);
    return <Popover open={open} onOpenChange={setOpen} trigger={["hover", "focus"]} mouseEnterDelay={0.1} mouseLeaveDelay={0.15} placement="bottomRight" arrow={false}
        content={<div id={id} className="creation-quick-settings" role="dialog" aria-label="创作快捷设置" aria-modal={false}>
            <div className="creation-quick-settings-row"><span id={`${id}-inspiration`}>显示灵感</span><Switch size="small" aria-labelledby={`${id}-inspiration`} checked={showInspiration} onChange={rememberShowInspiration} /></div>
            <div className="creation-quick-settings-row"><span id={`${id}-context-usage`}>显示上下文用量</span><Switch size="small" aria-labelledby={`${id}-context-usage`} checked={showContextUsage} onChange={rememberShowContextUsage} /></div>
            <div className="creation-quick-settings-row"><span id={`${id}-model-health`}>显示模型调用状态</span><Switch size="small" aria-labelledby={`${id}-model-health`} checked={showModelCallHealth} onChange={rememberShowModelCallHealth} /></div>
        </div>}>
        <Button ref={trigger} type="text" aria-label="创作快捷设置" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} icon={<Settings2 size={17} />} />
    </Popover>;
}
