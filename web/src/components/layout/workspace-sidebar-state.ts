import { STORAGE_KEYS } from "@/constants/storage-keys";
import { APP_EVENTS } from "@/constants/events";

type WorkspaceSidebarStorage = Pick<Storage, "getItem" | "setItem">;

function workspaceSidebarStorage(storage?: WorkspaceSidebarStorage) {
    if (storage) return storage;
    if (typeof window === "undefined") return undefined;
    try {
        return window.localStorage;
    } catch {
        return undefined;
    }
}

export function readWorkspaceSidebarCollapsed(storage?: WorkspaceSidebarStorage) {
    try {
        return workspaceSidebarStorage(storage)?.getItem(STORAGE_KEYS.workspaceSidebarCollapsed) === "1";
    } catch {
        return false;
    }
}

export function writeWorkspaceSidebarCollapsed(collapsed: boolean, storage?: WorkspaceSidebarStorage) {
    try {
        workspaceSidebarStorage(storage)?.setItem(STORAGE_KEYS.workspaceSidebarCollapsed, collapsed ? "1" : "0");
    } catch {
        // localStorage 不可用时保留当前内存状态，不能阻断侧栏交互。
    }
}

export function publishWorkspaceSidebarCollapsed(collapsed: boolean) {
    writeWorkspaceSidebarCollapsed(collapsed);
    window.dispatchEvent(new CustomEvent(APP_EVENTS.sidebarCollapsedChange, { detail: { collapsed } }));
}

export function subscribeWorkspaceSidebarCollapsed(onChange: (collapsed: boolean) => void) {
    const handleChange = (event: Event) => onChange(Boolean((event as CustomEvent<{ collapsed?: boolean }>).detail?.collapsed));
    const handleStorage = (event: StorageEvent) => {
        if (event.key === STORAGE_KEYS.workspaceSidebarCollapsed) onChange(event.newValue === "1");
    };
    window.addEventListener(APP_EVENTS.sidebarCollapsedChange, handleChange);
    window.addEventListener("storage", handleStorage);
    return () => {
        window.removeEventListener(APP_EVENTS.sidebarCollapsedChange, handleChange);
        window.removeEventListener("storage", handleStorage);
    };
}
