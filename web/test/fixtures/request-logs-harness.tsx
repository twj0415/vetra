import { App, ConfigProvider } from "antd";
import { createRoot } from "react-dom/client";
import { getAntThemeConfig, getWorkspaceAntThemeConfig } from "@/lib/app-theme";
import LogsPage from "@/pages/logs";
import { MemoryRouter } from "react-router";

const dark = new URLSearchParams(location.search).has("dark");
document.documentElement.classList.toggle("dark", dark);
document.body.classList.add("app-user-overlays", "app-product-overlays");
createRoot(document.getElementById("root")!).render(
    <ConfigProvider theme={{ ...getAntThemeConfig(dark), ...getWorkspaceAntThemeConfig() }}>
        <App><MemoryRouter initialEntries={[location.pathname + location.search]}><div className="app-user-workspace app-product-workspace" style={{ height: "100dvh" }}><LogsPage /></div></MemoryRouter></App>
    </ConfigProvider>,
);
