import { useState } from "react";
import { createRoot } from "react-dom/client";
import { App, ConfigProvider } from "antd";
import { getAntThemeConfig, getWorkspaceAntThemeConfig } from "../../src/lib/app-theme";
import { CreationFileActions } from "../../src/pages/create/creation-file-actions";
import ImageLayersDialog from "../../src/components/image-layers/image-layers-dialog";
import { exportImageLayers } from "../../src/services/image-layers/export";
import { imageLayersDocumentFromPngs } from "../../src/lib/image-layers/document";
import { setActiveUserScope } from "../../src/lib/user-scope";
import { captureUserScope } from "../../src/lib/user-scope-guard";
import { localForageStorageForScope } from "../../src/lib/localforage-storage";
import type { RemoteResource } from "../../src/services/api/resources";
import { defaultConfig, encodeChannelModel, useConfigStore } from "../../src/stores/use-config-store";
import { defaultModelCapabilityConfig } from "../../src/lib/model-capabilities";
import "../../src/styles/globals.css";
import "../../src/styles/workspace-product.css";

const dark = new URLSearchParams(location.search).has("dark");
const auto = new URLSearchParams(location.search).has("auto");
const extract = new URLSearchParams(location.search).has("extract");
document.documentElement.classList.toggle("dark", dark);
document.body.classList.add("app-user-overlays", "app-product-overlays");
setActiveUserScope("image-layers-fixture");
if (auto) {
    const model = encodeChannelModel("302", "qwen-image-layered");
    useConfigStore.setState({ config: { ...defaultConfig, channels: [{ id: "302", name: "302", baseUrl: "https://api.302.ai", apiKey: "fixture-key", apiFormat: "openai", interfaceType: "302-qwen-image-layered", models: ["qwen-image-layered"], modelProfiles: [{ model: "qwen-image-layered", capability: "image", protocol: "302-qwen-image-layered", capabilityConfig: defaultModelCapabilityConfig("302-qwen-image-layered", "qwen-image-layered") }] }], model, imageModel: model } });
    if (new URLSearchParams(location.search).has("model-picker")) {
        const models = ["doubao-seedream-5-0-pro-260628", "doubao-seedream-5-0-flash-260915"];
        const config = useConfigStore.getState().config;
        useConfigStore.setState({ config: { ...config, channels: [...config.channels, { id: "ark", name: "火山", baseUrl: "https://ark.cn-beijing.volces.com", apiKey: "fixture-key", apiFormat: "openai", interfaceType: "volcengine-ark-image", models, modelProfiles: models.map(model => ({ model, capability: "image", protocol: "volcengine-ark-image", capabilityConfig: defaultModelCapabilityConfig("volcengine-ark-image", model) })) }] } });
    }
}
const resource = { id: "original", status: "ready", provider: "local", mimeType: "image/png", objectKey: "original.png" } as RemoteResource;
function Harness() {
    const [kind, setKind] = useState<"image" | "video">("image");
    const [layersOpen, setLayersOpen] = useState(true);
    return <ConfigProvider theme={getAntThemeConfig(dark)}><ConfigProvider theme={getWorkspaceAntThemeConfig()}><App><main className="app-user-workspace" style={{ padding: 24 }}><button onClick={() => setKind(kind === "image" ? "video" : "image")}>切换媒体类型</button>{extract ? layersOpen && <ImageLayersDialog resourceId="original" onExtract={async (document, ids) => { Object.assign(window, { extractedLayerNames: document.layers.filter(layer => ids.includes(layer.id)).map(layer => layer.name) }); }} onClose={() => setLayersOpen(false)} /> : <CreationFileActions resourceId="original" resource={resource} kind={kind} />}</main></App></ConfigProvider></ConfigProvider>;
}

Object.assign(window, { imageLayersFixture: { exportImageLayers, imageLayersDocumentFromPngs, setActiveUserScope, captureUserScope, localForageStorageForScope } });
createRoot(document.getElementById("root")!).render(<Harness />);
