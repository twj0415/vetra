import { expect, test } from "bun:test";
import { buildGenerationConfig } from "@/lib/canvas/canvas-generation-config";
import { normalizeImageAnimation } from "@/lib/image-animation";
import { defaultImageCapabilityConfig, modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { creationGenerationConfig, creationGenerationPreferences, creationParameterSummary } from "@/pages/create/creation-generation-config";
import { backendProviderConfig } from "@/services/api/generation-task";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

// 旧版本保存的能力配置没有 animatedGif 字段；GPT Image 2.6 仍应从默认能力拿到 GIF 支持。
function relayConfig(): AiConfig {
    const saved = defaultImageCapabilityConfig("openai-image", "legacy-saved-profile");
    const profile = (model: string) => ({ model, capability: "image" as const, protocol: "openai-image" as const, capabilityConfig: { version: 1, image: structuredClone(saved) } });
    return {
        ...defaultConfig,
        channels: [{ id: "relay", name: "Relay", baseUrl: "https://relay.example", apiKey: "fixture", apiFormat: "openai", interfaceType: "openai-image", models: ["gpt-image-2.6", "gpt-image-2.5-flare"], modelProfiles: [profile("gpt-image-2.6"), profile("gpt-image-2.5-flare")] }],
        imageModel: "relay::gpt-image-2.6",
        model: "relay::gpt-image-2.6",
    } as AiConfig;
}

test("GPT Image 2.6 supports GIF by default, including older saved profiles", () => {
    expect(defaultImageCapabilityConfig("openai-image", "gpt-image-2.6").animatedGif?.supported).toBe(true);
    expect(defaultImageCapabilityConfig("openai-image", "gpt-image-2.5-flare").animatedGif).toBeUndefined();
    expect(defaultImageCapabilityConfig("grok-image", "gpt-image-2.6").animatedGif).toBeUndefined();
    const config = relayConfig();
    expect(modelCapabilityConfigFor(config, "relay::gpt-image-2.6").image?.animatedGif?.supported).toBe(true);
    expect(modelCapabilityConfigFor(config, "relay::gpt-image-2.5-flare").image?.animatedGif).toBeUndefined();
});

test("GIF settings survive only on supported models and stay inside the official ranges", () => {
    const supported = defaultImageCapabilityConfig("openai-image", "gpt-image-2.6");
    expect(normalizeImageAnimation(supported, { imageOutputFormat: "gif", gifFrameCount: "40", gifFrameDurationMs: "5" })).toEqual({ imageOutputFormat: "gif", gifFrameCount: "16", gifFrameDurationMs: "20" });
    expect(normalizeImageAnimation(supported, { imageOutputFormat: "gif" })).toEqual({ imageOutputFormat: "gif", gifFrameCount: "9", gifFrameDurationMs: "200" });
    expect(normalizeImageAnimation(defaultImageCapabilityConfig("openai-image", "gpt-image-2.5-flare"), { imageOutputFormat: "gif", gifFrameCount: "4" })).toEqual({ imageOutputFormat: undefined, gifFrameCount: undefined, gifFrameDurationMs: undefined });
    expect(normalizeImageAnimation(supported, { imageOutputFormat: "", gifFrameCount: "4" }).imageOutputFormat).toBeUndefined();
});

test("the task wire sends GIF with an automatic frame size and without transparency", () => {
    const config = { ...relayConfig(), size: "16:9", transparentBackground: "true", imageOutputFormat: "gif", gifFrameCount: "4", gifFrameDurationMs: "120" };
    expect(backendProviderConfig(config, "image")).toMatchObject({ model: "gpt-image-2.6", interfaceType: "openai-image", size: "auto", transparentBackground: "false", imageOutputFormat: "gif", gifFrameCount: "4", gifFrameDurationMs: "120" });
    const staticWire = JSON.parse(JSON.stringify(backendProviderConfig({ ...config, imageOutputFormat: "" }, "image")));
    expect(staticWire).toMatchObject({ size: "16:9", transparentBackground: "true" });
    for (const key of ["imageOutputFormat", "gifFrameCount", "gifFrameDurationMs"]) expect(staticWire).not.toHaveProperty(key);
    expect(JSON.parse(JSON.stringify(backendProviderConfig(config, "video")))).not.toHaveProperty("imageOutputFormat");
});

test("creation settings carry GIF into the prepared options and drop it for models without GIF", () => {
    const config = relayConfig();
    const live = creationGenerationConfig(config, "image", { size: "1:1", imageOutputFormat: "gif", gifFrameCount: "6" }, "relay::gpt-image-2.6");
    expect(live).toMatchObject({ size: "1:1", imageOutputFormat: "gif", gifFrameCount: "6", gifFrameDurationMs: "200" });
    expect(creationGenerationPreferences("request", live, 1, "image").options).toMatchObject({ size: "auto", transparentBackground: "false", imageOutputFormat: "gif", gifFrameCount: "6", gifFrameDurationMs: "200" });
    expect(creationParameterSummary(config, "image", "relay::gpt-image-2.6", { imageOutputFormat: "gif", gifFrameCount: "6" }, 1)).toBe("GIF · 6 帧 · 1 张");
    const other = creationGenerationConfig(config, "image", { imageOutputFormat: "gif" }, "relay::gpt-image-2.5-flare");
    expect(other.imageOutputFormat).toBeUndefined();
    expect(creationGenerationPreferences("request", other, 1, "image").options).not.toHaveProperty("imageOutputFormat");
});

test("canvas tools ignore a node's GIF setting unless the node's own generation opts in", () => {
    const config = relayConfig();
    const node: CanvasNodeData = { id: "image", type: CanvasNodeType.Image, title: "image", position: { x: 0, y: 0 }, width: 100, height: 100, metadata: { model: "relay::gpt-image-2.6", size: "1:1", imageOutputFormat: "gif", gifFrameCount: "4" } };
    expect(buildGenerationConfig(config, node, "image").imageOutputFormat).toBeUndefined();
    expect(buildGenerationConfig(config, node, "image", undefined, { imageAnimation: true })).toMatchObject({ model: "relay::gpt-image-2.6", size: "1:1", imageOutputFormat: "gif", gifFrameCount: "4", gifFrameDurationMs: "200" });
});
