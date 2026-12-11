import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ModelCapabilityEditor } from "../src/components/model-capability-editor";
import { defaultModelCapabilityConfig, imageLayerDecompositionEnabled } from "../src/lib/model-capabilities";
import { modelCompatibilityError } from "../src/lib/model-selection";
import { validateImageCapability } from "../src/services/api/image-validation";
import { createModelChannel, defaultConfig, normalizeConfigSnapshot, selectableModelsByCapability } from "../src/stores/use-config-store";

test("拆层用途保存后与普通生图隔离，不影响图片类型和模型目录", () => {
    const config = normalizeConfigSnapshot({ config: JSON.parse(JSON.stringify({ ...defaultConfig, channels: [createModelChannel({
        id: "layers", name: "测试渠道", baseUrl: "https://api.example.com", apiKey: "fixture-key",
        models: ["normal", "layered", "marked", "disabled"],
        modelProfiles: [
            { model: "normal", capability: "image", protocol: "openai-image" },
            { model: "layered", capability: "image", protocol: "302-qwen-image-layered" },
            { model: "marked", capability: "image", protocol: "openai-image", capabilityConfig: { ...defaultModelCapabilityConfig("openai-image"), image: { ...defaultModelCapabilityConfig("openai-image").image!, layerDecomposition: true } } },
            { model: "disabled", capability: "image", protocol: "302-qwen-image-layered", capabilityConfig: { ...defaultModelCapabilityConfig("302-qwen-image-layered"), image: { ...defaultModelCapabilityConfig("302-qwen-image-layered").image!, layerDecomposition: false } } },
        ],
    })], imageModel: "layers::layered" })) }).config;
    expect(selectableModelsByCapability(config, "image")).toEqual(["layers::normal", "layers::marked"]);
    expect(selectableModelsByCapability(config, "image", "layer-decomposition")).toEqual(["layers::layered", "layers::marked"]);
    expect(selectableModelsByCapability(config)).toHaveLength(4);
    expect(config.imageModel).toBe("layers::normal");
    expect(config.channels[0].modelProfiles?.find(profile => profile.model === "marked")?.capabilityConfig?.image?.layerDecomposition).toBe(true);
    expect(modelCompatibilityError(config, "layers::marked", { capability: "image" })).toBe("");
    expect(modelCompatibilityError(config, "layers::layered", { capability: "image" })).toContain("仅支持拆层");
    expect(modelCompatibilityError(config, "layers::normal", { capability: "image" })).toBe("");
});

test("拆层默认值由专用协议决定，显式关闭会保留", () => {
    const config = defaultModelCapabilityConfig("302-qwen-image-layered");
    expect(imageLayerDecompositionEnabled(config, "302-qwen-image-layered")).toBe(true);
    expect(config.image?.references.maxImages).toBe(1);
    expect(config.image?.size.parameter).toBe("none");
    expect(imageLayerDecompositionEnabled(undefined, "openai-image")).toBe(false);
    expect(imageLayerDecompositionEnabled(defaultModelCapabilityConfig("openai-image", "qwen-image-layered"), "openai-image")).toBe(false);
    expect(() => validateImageCapability(config.image!, [])).toThrow("图片拆层");
    config.image!.layerDecomposition = false;
    expect(imageLayerDecompositionEnabled(config, "302-qwen-image-layered")).toBe(false);
});

test("图片能力编辑器显示有名称的拆层开关，文本和视频不显示", () => {
    for (const section of ["all", "protocol"] as const) {
        const html = renderToStaticMarkup(<ModelCapabilityEditor capability="image" protocol="302-qwen-image-layered" section={section} />);
        expect(html).toMatch(/role="switch"[^>]*aria-checked="true"[^>]*aria-label="图片拆层支持"/);
        expect(html).toContain("控制此模型是否出现在普通图片生成列表");
        expect(html).toContain("普通生图支持");
    }
    for (const capability of ["text", "video"] as const) {
        expect(renderToStaticMarkup(<ModelCapabilityEditor capability={capability} />)).not.toContain("图片拆层支持");
    }
});
