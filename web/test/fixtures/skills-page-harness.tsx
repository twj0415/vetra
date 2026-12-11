import { App, ConfigProvider } from "antd";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";

import { getAntThemeConfig, getWorkspaceAntThemeConfig } from "@/lib/app-theme";
import SkillsPage from "@/pages/skills";
import { useUserStore } from "@/stores/use-user-store";

const dark = new URLSearchParams(location.search).has("dark");
document.documentElement.classList.toggle("dark", dark);
document.body.classList.add("app-user-overlays", "app-product-overlays");
useUserStore.setState({ hydrated: true, storageMode: "local", user: { id: "skills-fixture", username: "local", displayName: "测试用户", role: "user", status: "active" } });

createRoot(document.getElementById("root")!).render(
    <MemoryRouter initialEntries={["/skills"]}>
        <ConfigProvider theme={{ ...getAntThemeConfig(dark), ...getWorkspaceAntThemeConfig() }}>
            <App>
                <div className="app-user-workspace app-product-workspace" style={{ height: "100dvh" }}><SkillsPage /></div>
            </App>
        </ConfigProvider>
    </MemoryRouter>,
);
