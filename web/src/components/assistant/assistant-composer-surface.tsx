import type { ComponentPropsWithoutRef, ReactNode } from "react";

export const ASSISTANT_EDITOR_CLASS_NAME = "creation-chat-mention-editor thin-scrollbar h-full w-full resize-none overflow-y-auto border-none bg-transparent px-3 py-1.5 text-[var(--fs-caption)] leading-[21px] !shadow-none !outline-none !ring-0 focus:!shadow-none focus:!outline-none focus:!ring-0 placeholder:text-[var(--muted-foreground)]";

export function AssistantComposerInput({ height, overlay, children }: { height: number; overlay?: ReactNode; children: ReactNode }) {
    return <div className={`canvas-assistant-input${overlay ? " has-overlay" : ""}`} style={{ height: height + 14 }}>{children}{overlay}</div>;
}

export function AssistantComposerFooter({ settings, actions }: { settings: ReactNode; actions: ReactNode }) {
    return <div className="canvas-assistant-composer-footer"><div className="canvas-assistant-composer-settings">{settings}</div><div className="canvas-assistant-composer-actions">{actions}</div></div>;
}

export function AssistantComposerSurface({ layout = "sidebar", dragging = false, className = "", ...props }: ComponentPropsWithoutRef<"footer"> & { layout?: "sidebar" | "chat"; dragging?: boolean }) {
    return <footer {...props} className={`canvas-assistant-composer${layout === "chat" ? " canvas-assistant-composer-chat" : ""}${dragging ? " is-file-dragging" : ""}${className ? ` ${className}` : ""}`} />;
}
