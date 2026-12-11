import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App, ConfigProvider } from "antd";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router";

import { WorkspaceSidebarNav } from "@/components/layout/workspace-sidebar-nav";
import { getAntThemeConfig, getWorkspaceAntThemeConfig } from "@/lib/app-theme";
import { useThemeStore } from "@/stores/use-theme-store";

const params = new URLSearchParams(location.search);
const dark = params.has("dark");
useThemeStore.getState().setTheme(dark ? "dark" : "light");
document.documentElement.classList.toggle("dark", dark);
document.body.classList.add("app-user-overlays", "app-product-overlays");
Object.assign(window, { sidebarFixture: { updateChecks: 0 } });

function Harness() {
    const collapsed = params.has("collapsed");
    const theme = useThemeStore((state) => state.theme);
    const route = useLocation();
    return <ConfigProvider theme={{ ...getAntThemeConfig(theme === "dark"), ...getWorkspaceAntThemeConfig() }}><App>
        <div className="app-user-workspace app-product-workspace" style={{ display: "flex", height: "100dvh" }}>
            <aside className={`app-workspace-sidebar is-mobile-expanded${collapsed ? " is-collapsed" : ""}`}>
                <WorkspaceSidebarNav collapsed={collapsed} onNavigate={() => {}} onOpenSearch={() => {}} />
            </aside>
            <main className="app-workspace-stage" style={{ flex: 1, padding: 24 }}><p>创作工作区</p><output aria-label="当前页面">{route.pathname}</output></main>
        </div>
    </App></ConfigProvider>;
}

// 侧栏用 React Query 读取创作会话角标，和应用一样需要 QueryClient。
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Harness /></MemoryRouter></QueryClientProvider>);
