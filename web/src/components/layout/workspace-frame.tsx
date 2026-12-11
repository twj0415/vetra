import type { CSSProperties, ReactNode, Ref } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { cn } from "@/lib/utils";

// 外壳只负责展示和交互入口；路由、数据和持久化由使用方提供。
const FRAME_CLIP: CSSProperties = { overflow: "clip" };

export function WorkspaceFrame({ children, sidebar, overlay, hideChrome = false, spatial = true, creation = false, mobileViewport = false, mobileExpanded = false, collapsed = false, sidebarRef, menuButtonRef, onToggleSidebar, onCloseSidebar }: {
    children: ReactNode;
    sidebar: ReactNode;
    overlay?: ReactNode;
    hideChrome?: boolean;
    spatial?: boolean;
    creation?: boolean;
    mobileViewport?: boolean;
    mobileExpanded?: boolean;
    collapsed?: boolean;
    sidebarRef?: Ref<HTMLElement>;
    menuButtonRef?: Ref<HTMLButtonElement>;
    onToggleSidebar: () => void;
    onCloseSidebar: () => void;
}) {
    const expanded = mobileViewport ? mobileExpanded : !collapsed;
    const label = expanded ? "收起侧栏" : "展开侧栏";
    return <div className={cn("app-workspace-shell flex h-[calc(100dvh-var(--app-titlebar-height))] min-h-0 w-full flex-col overflow-hidden", spatial && "is-spatial", creation && "is-creation-workspace")} style={FRAME_CLIP}>
        {!hideChrome && mobileExpanded ? <button type="button" className="app-workspace-sidebar-scrim lg:hidden" aria-label="收起侧栏" tabIndex={-1} onClick={onCloseSidebar} /> : null}
        <div className="app-workspace-main-row flex min-h-0 min-w-0 flex-1 overflow-hidden" style={FRAME_CLIP}>
            {!hideChrome ? <aside ref={sidebarRef} id="workspace-sidebar" aria-label="工作区导航" tabIndex={-1} inert={mobileViewport && !mobileExpanded} className={cn("app-workspace-sidebar flex h-full shrink-0 flex-col overflow-hidden", mobileExpanded && "is-mobile-expanded", collapsed && "is-collapsed")}>{sidebar}</aside> : null}
            <div className={cn("app-workspace-stage relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden", !hideChrome && "has-sidebar-toggle")} style={FRAME_CLIP}>
                {!hideChrome ? <button ref={menuButtonRef} type="button" className={cn("app-workspace-sidebar-toggle app-workspace-topbar-icon-button app-workspace-floating-menu", mobileExpanded && "is-mobile-expanded")} aria-label={label} title={label} aria-controls="workspace-sidebar" aria-expanded={expanded} onClick={onToggleSidebar}>
                    {expanded ? <PanelLeftClose className="size-4" strokeWidth={1.7} aria-hidden /> : <PanelLeftOpen className="size-4" strokeWidth={1.7} aria-hidden />}
                </button> : null}
                <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden" style={FRAME_CLIP} inert={!hideChrome && mobileViewport && mobileExpanded}>{children}</div>
            </div>
        </div>
        {overlay}
    </div>;
}
