import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { WorkspaceFrame } from "@/components/layout/workspace-frame";

import { WorkspaceSidebarNav } from "@/components/layout/workspace-sidebar-nav";
import { readWorkspaceSidebarCollapsed, writeWorkspaceSidebarCollapsed } from "@/components/layout/workspace-sidebar-state";
import { useDesktopUpdateBootstrap } from "@/hooks/use-desktop-update";
import { useUserStore } from "@/stores/use-user-store";
import { APP_EVENTS } from "@/constants/events";
import { isCanvasEditorPath, ROUTES } from "@/constants/routes";

const WorkspaceCommandPalette = lazy(() => import("@/components/layout/workspace-command-palette").then((module) => ({ default: module.WorkspaceCommandPalette })));

export function AppWorkspaceShell({ children }: { children: ReactNode }) {
    const { pathname, search, hash } = useLocation();
    const navigate = useNavigate();
    const [mobileSidebarExpanded, setMobileSidebarExpanded] = useState(false);
    const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(readWorkspaceSidebarCollapsed);
    const [mobileViewport, setMobileViewport] = useState(() => window.matchMedia("(max-width: 1023px)").matches);
    const sidebarRef = useRef<HTMLElement>(null);
    const menuButtonRef = useRef<HTMLButtonElement>(null);
    const [paletteOpen, setPaletteOpen] = useState(false);
    const user = useUserStore((state) => state.user);
    const accountId = user?.id || "";
    const [creationReturn, setCreationReturn] = useState({ accountId, path: ROUTES.home as string });
    useDesktopUpdateBootstrap();

    const hideChrome = isCanvasEditorPath(pathname);
    const spatialWorkbench = !hideChrome;
    const creationWorkspace = pathname === ROUTES.home || pathname === ROUTES.create;
    const currentPath = pathname + search + hash;
    const creationPath = creationWorkspace ? currentPath : creationReturn.accountId === accountId ? creationReturn.path : ROUTES.home;

    // 由常驻外壳记住创作入口，页面卸载或侧栏隐藏时仍可回到当前对话。
    useLayoutEffect(() => {
        setCreationReturn((previous) => {
            if (previous.accountId !== accountId) return { accountId, path: ROUTES.home };
            if (!creationWorkspace || previous.path === currentPath) return previous;
            return { accountId, path: currentPath };
        });
    }, [accountId, creationWorkspace, currentPath]);

    const toggleSidebar = () => {
        if (mobileViewport) {
            setMobileSidebarExpanded((expanded) => !expanded);
            return;
        }
        const collapsed = !desktopSidebarCollapsed;
        setDesktopSidebarCollapsed(collapsed);
        writeWorkspaceSidebarCollapsed(collapsed);
    };

    const handleNavClick = () => {
        if (mobileViewport) setMobileSidebarExpanded(false);
    };

    useEffect(() => {
        const media = window.matchMedia("(max-width: 1023px)");
        const handleChange = () => {
            setMobileViewport(media.matches);
            setMobileSidebarExpanded(false);
        };
        media.addEventListener("change", handleChange);
        return () => media.removeEventListener("change", handleChange);
    }, []);

    useEffect(() => {
        setMobileSidebarExpanded(false);
    }, [pathname]);

    useEffect(() => {
        if (!mobileSidebarExpanded) return;
        const focusFrame = requestAnimationFrame(() => sidebarRef.current?.focus({ preventScroll: true }));
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key === "Escape" && !event.defaultPrevented) setMobileSidebarExpanded(false);
        };
        window.addEventListener("keydown", handleEscape);
        return () => {
            cancelAnimationFrame(focusFrame);
            window.removeEventListener("keydown", handleEscape);
            requestAnimationFrame(() => menuButtonRef.current?.focus());
        };
    }, [mobileSidebarExpanded]);

    const sidebarCollapsed = !mobileViewport && desktopSidebarCollapsed;

    // ⌘K / Ctrl+K 全局呼出搜索面板。
    useEffect(() => {
        const handler = (event: KeyboardEvent) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
                event.preventDefault();
                setPaletteOpen((open) => !open);
            }
        };
        window.addEventListener("keydown", handler);
        return () => window.removeEventListener("keydown", handler);
    }, []);

    useEffect(() => {
        const handleWorkspaceNavigation = (rawEvent: Event) => {
            const event = rawEvent as CustomEvent<{ to?: string }>;
            if (!event.detail?.to) return;
            event.preventDefault();
            navigate(event.detail.to);
        };
        window.addEventListener(APP_EVENTS.navigate, handleWorkspaceNavigation);
        return () => window.removeEventListener(APP_EVENTS.navigate, handleWorkspaceNavigation);
    }, [navigate]);

    return (
        <>
            <WorkspaceFrame hideChrome={hideChrome} spatial={spatialWorkbench} creation={creationWorkspace}
                mobileViewport={mobileViewport} mobileExpanded={mobileSidebarExpanded} collapsed={sidebarCollapsed}
                sidebarRef={sidebarRef} menuButtonRef={menuButtonRef} onToggleSidebar={toggleSidebar} onCloseSidebar={() => setMobileSidebarExpanded(false)}
                sidebar={<WorkspaceSidebarNav collapsed={sidebarCollapsed} creationPath={creationPath} onNavigate={handleNavClick} onOpenSearch={() => setPaletteOpen(true)} />}
                overlay={paletteOpen ? <Suspense fallback={null}><WorkspaceCommandPalette open onClose={() => setPaletteOpen(false)} /></Suspense> : null}>
                {children}
            </WorkspaceFrame>
        </>
    );
}
