import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import type { CanvasSidePanelId } from "@/components/canvas/panels/canvas-side-panel-types";
import { getActiveUserScope, getActiveUserScopeEpoch, scopedLocalStorage, subscribeUserScope } from "@/lib/user-scope";

const STORAGE_KEY = "canvas:side-panel";
const PANEL_IDS: readonly CanvasSidePanelId[] = ["project", "nodes", "assets", "tasks"];

type StoredPanel = CanvasSidePanelId | "closed" | null;

/**
 * 左侧面板的开合状态。记住上次打开的面板（按用户隔离）；从没设置过时，
 * 关联短剧项目的画布默认打开「项目」，其他画布默认收起。
 */
export function useCanvasSidePanel(projectLinked: boolean) {
    const scope = useSyncExternalStore(subscribeUserScope, () => `${getActiveUserScope()}:${getActiveUserScopeEpoch()}`, () => "");
    const [stored, setStored] = useState<{ scope: string; value: StoredPanel }>(() => ({ scope, value: readStoredPanel() }));
    useEffect(() => {
        if (stored.scope !== scope) setStored({ scope, value: readStoredPanel() });
    }, [scope, stored.scope]);

    const value = stored.scope === scope ? stored.value : readStoredPanel();
    const panel: CanvasSidePanelId | null = value === "closed"
        ? null
        : value === null
          ? projectLinked ? "project" : null
          : value === "project" && !projectLinked ? null : value;

    const setPanel = useCallback((next: CanvasSidePanelId | null) => {
        const nextValue: StoredPanel = next || "closed";
        scopedLocalStorage.setItem(STORAGE_KEY, nextValue);
        setStored({ scope, value: nextValue });
    }, [scope]);

    return { panel, setPanel };
}

function readStoredPanel(): StoredPanel {
    const raw = scopedLocalStorage.getItem(STORAGE_KEY);
    if (raw === "closed") return "closed";
    return PANEL_IDS.includes(raw as CanvasSidePanelId) ? (raw as CanvasSidePanelId) : null;
}
