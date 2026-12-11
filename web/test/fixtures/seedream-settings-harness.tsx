import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ConfigProvider } from "antd";
import { CanvasImageSettingsPopover } from "@/components/canvas/canvas-image-settings-popover";
import { buildGenerationConfig } from "@/lib/canvas/canvas-generation-config";
import { getAntThemeConfig } from "@/lib/app-theme";
import { backendProviderConfig } from "@/services/api/generation-task";
import { createModelChannel, defaultConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

const params = new URLSearchParams(location.search);
const model = params.get("family") === "4.5" ? "seedream-4-5-251128" : "dola-seedream-5-0-pro-260628";
const channel = createModelChannel({ id: "fixture", name: "Fixture", baseUrl: "https://example.invalid/v1", apiKey: "fixture", interfaceType: "openai-image", models: [model], modelProfiles: [{ model, capability: "image", protocol: "openai-image" }] });
const config = { ...defaultConfig, channels: [channel], imageModel: `fixture::${model}` };
const initial: CanvasNodeData = { id: "root", type: CanvasNodeType.Image, title: "Seedream", position: { x: 0, y: 0 }, metadata: { model: config.imageModel, size: "2K", count: 1, prompt: "Separate the plant" } };
const dark = params.get("theme") === "dark";
document.documentElement.classList.toggle("dark", dark);

function Harness() {
    const [node, setNode] = useState(initial);
    const current = buildGenerationConfig(config, node, "image");
    return <main style={{ padding: 32, paddingTop: 100 }}>
        <CanvasImageSettingsPopover config={current} placement="bottomLeft" onConfigChange={(key, value) => setNode(previous => ({ ...previous, metadata: { ...previous.metadata, [key]: key === "count" ? Number(value) : value } }))} />
        <output data-testid="wire" style={{ display: "none" }}>{JSON.stringify(backendProviderConfig(current))}</output>
        <button style={{ display: "block", marginTop: 480 }} onClick={() => setNode(JSON.parse(JSON.stringify(node)))}>重新读取节点</button>
    </main>;
}

createRoot(document.getElementById("root")!).render(<ConfigProvider theme={getAntThemeConfig(dark)}><Harness /></ConfigProvider>);
