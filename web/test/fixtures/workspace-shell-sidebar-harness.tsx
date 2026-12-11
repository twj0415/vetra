import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation, useNavigate } from "react-router";

import { AppWorkspaceShell } from "@/components/layout/app-top-nav";

document.documentElement.classList.toggle("dark", new URLSearchParams(location.search).has("dark"));
document.body.classList.add("app-user-overlays", "app-product-overlays");

function NavigationHarness() {
    const { pathname, search, hash } = useLocation();
    const navigate = useNavigate();
    return <main aria-label="创作内容">
        <output data-testid="current-path">{pathname + search + hash}</output>
        <button onClick={() => navigate("/?conversation=conversation-a")}>打开对话 A</button>
        <button onClick={() => navigate("/create?conversation=conversation%2Fb#reply")}>打开对话 B</button>
        <button onClick={() => navigate("/")}>新对话</button>
        <button onClick={() => navigate("/settings?section=models")}>打开设置</button>
        <button onClick={() => navigate("/canvas/project-a")}>打开画布</button>
        <button onClick={() => navigate("/assets?conversation=unrelated")}>打开资产筛选</button>
    </main>;
}

// 侧栏用 React Query 读取创作会话角标，和应用一样需要 QueryClient。
createRoot(document.getElementById("root")!).render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={["/"]}>
            <div className="app-user-workspace app-product-workspace">
                <AppWorkspaceShell>
                    <header className="creation-chat-header"><h1>创作</h1></header>
                    {new URLSearchParams(location.search).has("navigation") ? <NavigationHarness /> : <main aria-label="创作内容" />}
                </AppWorkspaceShell>
            </div>
        </MemoryRouter>
    </QueryClientProvider>,
);
