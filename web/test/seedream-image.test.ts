import { describe, expect, test } from "bun:test";
import { seedreamImageCapability } from "../src/lib/seedream-image";
import { backendProviderConfig } from "../src/services/api/generation-task";
import { defaultConfig, selectableModelsByCapability } from "../src/stores/use-config-store";
import { imageLayersModelConfig } from "../src/services/image-layers/provider";
import { defaultImageCapabilityConfig, upgradeGPTImageCapability } from "../src/lib/model-capabilities";

describe("Seedream model capabilities", () => {
    test("火山 Pro 支持拆层，Flash 保留生图且不会进入拆层目录", () => {
        const pro = "doubao-seedream-5-0-pro-260628", flash = "doubao-seedream-5-0-flash-260915", lite = "seedream-5-0-260128";
        const config = { ...defaultConfig, channels: [{ id: "ark", name: "Ark", baseUrl: "https://example.com/api/v3", apiKey: "fixture", apiFormat: "openai" as const, interfaceType: "volcengine-ark-image" as const, models: [pro, flash, lite] }] };
        expect(selectableModelsByCapability(config, "image")).toEqual(["ark::" + pro, "ark::" + flash, "ark::" + lite]);
        expect(selectableModelsByCapability(config, "image", "layer-decomposition")).toEqual(["ark::" + pro]);
        const split = imageLayersModelConfig(config, "ark::" + pro);
        expect(backendProviderConfig(split).seedreamMode).toBe("layers");
        expect(split.seedreamOutputFormat).toBe("png"); expect(split.count).toBe("1");
        expect(() => imageLayersModelConfig(config, "ark::" + flash)).toThrow("拆层");
        expect(() => imageLayersModelConfig(config, "ark::" + lite)).toThrow("拆层");
    });
    test("upgrades legacy defaults while preserving explicit channel limits and protocols", () => {
        const name = "dola-seedream-5-0-pro-260628";
        const legacy = defaultImageCapabilityConfig("openai-image");
        expect(upgradeGPTImageCapability(legacy, "openai-image", name).size.default).toBe("2K");
        legacy.references.maxImages = 2;
        expect(upgradeGPTImageCapability(legacy, "openai-image", name)).toBe(legacy);
        expect(defaultImageCapabilityConfig("gemini-image", name).size.default).not.toBe("2K");
    });
    test("Pro and Flash expose their actual sizes and alpha editing", () => {
        const p = seedreamImageCapability("channel::doubao-seedream-5-0-pro-260628")!;
        expect(p.size.values).toEqual(["1K", "1.5K", "2K"]);
        expect(p.references.maxImages).toBe(10);
        expect(p.references.maskSupported).toBe(false);
        expect(p.transparentBackground.supported).toBe(true);
        expect(p.quality.supported).toBe(false);
    });
    test("Lite supports 4K and fourteen references", () => {
        const p = seedreamImageCapability("seedream-5-0-260128")!;
        expect(p.size.values).toContain("4K");
        expect(p.references.maxImages).toBe(14);
        expect(p.transparentBackground.supported).toBe(false);
    });
    test("task serialization preserves the chosen Seedream operation", () => {
        const config = { ...defaultConfig, model: "dola-seedream-5-0-pro-260628", seedreamMode: "layers", seedreamMaxImages: "1", seedreamOutputFormat: "png", seedreamOptimize: "fast", seedreamWatermark: "false" };
        const wire = backendProviderConfig(config);
        expect(wire.seedreamMode).toBe("layers");
        expect(wire.seedreamOutputFormat).toBe("png");
        expect(wire.seedreamWatermark).toBe("false");
    });
});
