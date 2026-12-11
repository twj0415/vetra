import { createRoot } from "react-dom/client";
import { App, ConfigProvider } from "antd";
import { MemoryRouter } from "react-router";
import { getAntThemeConfig, getWorkspaceAntThemeConfig } from "../../src/lib/app-theme";
import "antd/dist/reset.css";
import "../../src/styles/globals.css";
import "../../src/styles/vetra-local-overrides.css";
import "../../src/styles/collection-page.css";
import "../../src/styles/workspace-product.css";
import TasksPage from "../../src/pages/tasks";
import { useCanvasStore } from "../../src/stores/canvas/use-canvas-store";

// An empty loaded-canvas set proves the page discovers records independently of nodes.
useCanvasStore.setState({ projects: [] });
const dark = new URLSearchParams(location.search).has("dark");
document.documentElement.classList.toggle("dark", dark);
document.body.classList.add("app-user-overlays", "app-product-overlays");
createRoot(document.getElementById("root")!).render(
    <ConfigProvider theme={getAntThemeConfig(dark)}>
        <ConfigProvider theme={getWorkspaceAntThemeConfig()}>
            <App><MemoryRouter><div className="app-user-workspace app-product-workspace h-dvh overflow-hidden"><TasksPage /></div></MemoryRouter></App>
        </ConfigProvider>
    </ConfigProvider>,
);
