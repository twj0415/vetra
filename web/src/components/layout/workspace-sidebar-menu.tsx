import { Popover } from "react-aria-components";
import { Moon, Settings, Sun } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "react-router";

import { WorkspaceSidebarUpdate } from "@/components/layout/workspace-sidebar-update";
import { AnimatedThemeToggler } from "@/components/ui/animated-theme-toggler";
import { cn } from "@/lib/utils";
import { useThemeStore } from "@/stores/use-theme-store";

import "./workspace-sidebar-menu.css";
import { ROUTES } from "@/constants/routes";

export function WorkspaceSidebarMenu({ collapsed, onNavigate }: { collapsed: boolean; onNavigate: () => void }) {
    const [open, setOpen] = useState(false);
    const [updateContainer, setUpdateContainer] = useState<HTMLDivElement | null>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const focusOnOpenRef = useRef(false);
    const keyboardInteractionRef = useRef(false);
    const panelId = useId();
    const location = useLocation();
    const theme = useThemeStore((state) => state.theme);
    const setTheme = useThemeStore((state) => state.setTheme);
    const cancelClose = () => {
        if (closeTimerRef.current !== null) {
            clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
    };
    const openMenu = (focus = false) => {
        cancelClose();
        focusOnOpenRef.current = focus;
        keyboardInteractionRef.current = focus;
        if (open && focus) panelRef.current?.querySelector<HTMLElement>("a[href], button:not(:disabled)")?.focus({ preventScroll: true });
        setOpen(true);
    };
    const scheduleClose = () => {
        cancelClose();
        // Allow the pointer to cross the gap between the trigger and its portal.
        closeTimerRef.current = setTimeout(() => {
            closeTimerRef.current = null;
            if (triggerRef.current?.matches(":hover") || panelRef.current?.matches(":hover") || (keyboardInteractionRef.current && panelRef.current?.contains(document.activeElement))) return;
            setOpen(false);
        }, 160);
    };

    useEffect(() => () => {
        if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
    }, []);
    useEffect(() => setOpen(false), [location.key, collapsed]);
    useEffect(() => {
        if (!open) return;
        const frame = focusOnOpenRef.current ? requestAnimationFrame(() => panelRef.current?.querySelector<HTMLElement>("a[href], button:not(:disabled)")?.focus({ preventScroll: true })) : undefined;
        const isInside = (target: EventTarget | null) => target instanceof Node && Boolean(triggerRef.current?.contains(target) || panelRef.current?.contains(target));
        const dismiss = (event: PointerEvent) => {
            keyboardInteractionRef.current = false;
            const target = event.target;
            if (!(target instanceof Element) || isInside(target) || target.closest(".ant-modal-root, .ant-drawer")) return;
            setOpen(false);
        };
        // Nested portals follow their React owner; use DOM boundaries for hover and keyboard handling.
        const enter = (event: PointerEvent | FocusEvent) => { if (isInside(event.target)) cancelClose(); };
        const leave = (event: PointerEvent | FocusEvent) => { if (isInside(event.target) && !isInside(event.relatedTarget)) scheduleClose(); };
        const keydown = (event: KeyboardEvent) => {
            if (!(event.target instanceof Node) || !panelRef.current?.contains(event.target)) return;
            keyboardInteractionRef.current = true;
            if (event.key === "Escape") {
                event.stopPropagation();
                setOpen(false);
                triggerRef.current?.focus();
            }
            if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
                event.preventDefault();
                const controls = Array.from(panelRef.current.querySelectorAll<HTMLElement>("a[href], button:not(:disabled)"));
                const index = controls.indexOf(document.activeElement as HTMLElement);
                const next = event.key === "Home" ? 0 : event.key === "End" ? controls.length - 1 : (index + (event.key === "ArrowUp" ? -1 : 1) + controls.length) % controls.length;
                controls[next]?.focus();
            }
        };
        window.addEventListener("pointerdown", dismiss, true);
        window.addEventListener("pointerover", enter, true);
        window.addEventListener("pointerout", leave, true);
        window.addEventListener("focusin", enter, true);
        window.addEventListener("focusout", leave, true);
        window.addEventListener("keydown", keydown, true);
        return () => {
            if (frame !== undefined) cancelAnimationFrame(frame);
            window.removeEventListener("pointerdown", dismiss, true);
            window.removeEventListener("pointerover", enter, true);
            window.removeEventListener("pointerout", leave, true);
            window.removeEventListener("focusin", enter, true);
            window.removeEventListener("focusout", leave, true);
            window.removeEventListener("keydown", keydown, true);
        };
    }, [open]);

    const content = (
        <div ref={panelRef} id={panelId} className="app-workspace-sidebar-menu-panel" role="group" aria-label="设置与帮助">
            <Link to={ROUTES.settings} className="app-workspace-sidebar-menu-item" aria-current={location.pathname === ROUTES.settings ? "page" : undefined} onClick={() => { setOpen(false); onNavigate(); }}>
                <Settings aria-hidden="true" />
                <span>设置</span>
            </Link>
            <AnimatedThemeToggler theme={theme} onThemeChange={setTheme} className="app-workspace-sidebar-menu-item" aria-label={theme === "dark" ? "切换到浅色模式" : "切换到深色模式"}>
                {theme === "dark" ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
                <span>外观</span>
                <span className="app-workspace-sidebar-menu-meta">{theme === "dark" ? "深色" : "浅色"}</span>
            </AnimatedThemeToggler>
        </div>
    );

    return (
        <div className={cn("app-workspace-sidebar-menu", collapsed && "is-collapsed")}>
            <button ref={triggerRef} type="button" className="app-workspace-sidebar-menu-trigger" aria-label="设置与帮助" aria-expanded={open} aria-controls={open ? panelId : undefined} onPointerEnter={(event) => {
                if (event.pointerType !== "touch") openMenu();
            }} onPointerLeave={scheduleClose} onClick={(event) => openMenu(event.detail === 0)} onKeyDown={(event) => {
                if (event.key === "Escape") setOpen(false);
                if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); openMenu(true); }
            }}>
                <Settings aria-hidden="true" />
            </button>
            <div ref={setUpdateContainer} className="app-workspace-sidebar-menu-version" />
            <Popover triggerRef={triggerRef} isOpen={open} onOpenChange={setOpen} isNonModal placement="top start" offset={8} className="app-workspace-sidebar-menu-popover">
                {content}
            </Popover>
            <WorkspaceSidebarUpdate collapsed={false} presentation="menu" menuContainer={updateContainer} />
        </div>
    );
}
