import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link, useLocation, useSearchParams } from "react-router";

import { BrandLogoFrame } from "@/components/brand/brand-logo";
import { WorkspaceSidebarMenu } from "@/components/layout/workspace-sidebar-menu";
import { WorkspaceSidebarSurface } from "@/components/layout/workspace-sidebar-surface";
import { NAVIGATION_ITEMS } from "@/constants/navigation";
import { QUERY_KEYS } from "@/constants/query-keys";
import { ROUTES } from "@/constants/routes";
import { preloadWorkspaceRoute } from "@/lib/workspace-route-modules";
import { creationConversationsApi } from "@/services/api/creation-conversations";
import { useAppearanceStore } from "@/stores/use-appearance-store";
import { useUserStore } from "@/stores/use-user-store";

export type { WorkspaceNavItem } from "@/components/layout/workspace-sidebar-surface";

export function WorkspaceSidebarNav({ collapsed, creationPath = ROUTES.home, onNavigate, onOpenSearch }: { collapsed: boolean; creationPath?: string; onNavigate: () => void; onOpenSearch: () => void }) {
    const { pathname } = useLocation();
    const [searchParams] = useSearchParams();
    const appearance = useAppearanceStore((state) => state.appearance);
    const accountId = useUserStore((state) => state.user?.id || "");
    // 角标只统计尚未查看结果的会话，继续由产品容器查询。
    const summary = useQuery({
        queryKey: QUERY_KEYS.creationConversationSummary(accountId),
        queryFn: ({ signal }) => creationConversationsApi.summary(signal),
        enabled: Boolean(accountId),
        refetchInterval: 60_000,
    });
    const unread = summary.data?.unread || 0;
    const groups = useMemo(() => [{ items: NAVIGATION_ITEMS.filter((item) => item.id !== "settings").map((item) => ({
        id: item.id,
        title: item.label,
        icon: item.icon,
        to: item.id === "create" ? creationPath : item.to,
        badge: item.id === "create" && unread > 0 ? unread : undefined,
    })) }], [creationPath, unread]);
    const slug = pathname.split("/").filter(Boolean)[0] || "create";
    const section = searchParams.get("section");
    const activeId = slug === "settings" && section ? `settings:${section}` : slug;

    return <WorkspaceSidebarSurface
        collapsed={collapsed}
        groups={groups}
        activeId={activeId}
        brandName={appearance.brandName}
        brandLogo={<BrandLogoFrame className="app-workspace-brand-mark grid size-8 shrink-0 place-items-center rounded-[var(--r-sm)] shadow-sm" logoClassName="size-6 object-contain" alt="" fallback={<span className="app-workspace-brand-placeholder" aria-hidden>VT</span>} />}
        homePath={creationPath}
        onHome={onNavigate}
        onNavigate={onNavigate}
        onOpenSearch={onOpenSearch}
        renderLink={(to, props) => <Link {...props} to={to} onFocus={() => preloadWorkspaceRoute(to)} onPointerDown={() => preloadWorkspaceRoute(to)} onPointerEnter={() => preloadWorkspaceRoute(to)} />}
        footer={<WorkspaceSidebarMenu collapsed={collapsed} onNavigate={onNavigate} />}
    />;
}
