import type { KeyboardEvent, ReactNode } from "react";

import { cn } from "@/lib/utils";

type WorkspaceEntryCardProps = {
    ariaLabel: string;
    className?: string;
    cover: ReactNode;
    title: ReactNode;
    updatedAt: string;
    actions?: ReactNode;
    onOpen: () => void;
    onPointerEnter?: () => void;
    onPointerDown?: () => void;
    onFocusCapture?: () => void;
    openDisabled?: boolean;
    /** 内联重命名的输入框。按钮里不能放输入框，编辑期间打开区退回普通容器，标题位换成输入框。 */
    titleEditor?: ReactNode;
};

export function WorkspaceEntryCard({ ariaLabel, className, cover, title, updatedAt, actions, onOpen, onPointerEnter, onPointerDown, onFocusCapture, openDisabled = false, titleEditor }: WorkspaceEntryCardProps) {
    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.target !== event.currentTarget || openDisabled) return;
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onOpen();
        }
    };
    const openProps = titleEditor
        ? {}
        : { role: "button", tabIndex: 0, "aria-label": ariaLabel, "aria-disabled": openDisabled || undefined, onClick: () => !openDisabled && onOpen(), onKeyDown: handleKeyDown };

    return (
        <article className={cn("workspace-entry-card", className)} onPointerEnter={onPointerEnter} onPointerDown={onPointerDown} onFocusCapture={onFocusCapture}>
            <div className="workspace-entry-cover" {...openProps}>
                <div className="workspace-entry-media" aria-hidden="true">{cover}</div>
            </div>
            <div className="workspace-entry-details">
                <div className="workspace-entry-title">{titleEditor ?? <button type="button" disabled={openDisabled} onClick={onOpen}>{title}</button>}</div>
                <time className="workspace-entry-date" dateTime={updatedAt}>{formatLibraryDate(updatedAt)}</time>
            </div>
            <div className="workspace-entry-actions">{actions}</div>
        </article>
    );
}

export function formatLibraryDate(value: string) {
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) return "时间不可用";
    const date = new Date(timestamp);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}
