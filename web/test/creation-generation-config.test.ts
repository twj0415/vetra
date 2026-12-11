import { expect, test } from "bun:test";
import { creationGenerationConfig, creationGenerationPreferences } from "@/pages/create/creation-generation-config";
import { createModelConfigRepository } from "@/services/model-config-repository";
import { defaultConfig, normalizeConfigSnapshot, type AiConfig } from "@/stores/use-config-store";

test("creation confirmation stays enabled unless the user explicitly disables it", () => {
    const config = normalizeConfigSnapshot({ config: {} }).config;
    expect(config.creationImageConfirmation).toBe(true);
    expect(config.creationVideoConfirmation).toBe(true);
    const malformed = normalizeConfigSnapshot({ config: { creationImageConfirmation: "false", creationVideoConfirmation: null, creationImageCount: "100" } as unknown as AiConfig }).config;
    expect(malformed.creationImageConfirmation).toBe(true); expect(malformed.creationVideoConfirmation).toBe(true); expect(malformed.creationImageCount).toBe("1");
});

test("creation defaults remain separate and explicit task options do not overwrite them", () => {
    const config = { ...defaultConfig, creationImageOptions: { size: "3:4", quality: "high" }, creationVideoOptions: { size: "16:9", videoSeconds: "10" } };
    const snapshot = structuredClone(config);
    expect(creationGenerationConfig(config, "image").size).toBe("3:4");
    expect(creationGenerationConfig(config, "video").size).toBe("16:9");
    expect(creationGenerationConfig(config, "image", { size: "1:1" }).size).toBe("1:1");
    expect(creationGenerationConfig(config, "video", { videoSeconds: "5" }).videoSeconds).toBe("5");
    expect(config).toEqual(snapshot);
});

test("image size selection intent persists in generation preferences", () => {
    const selected = creationGenerationPreferences("request-1", structuredClone(defaultConfig), 1, "image", true);
    const automatic = creationGenerationPreferences("request-2", structuredClone(defaultConfig), 1, "image");
    expect(selected.imageSizeManuallySelected).toBe(true);
    expect(automatic.imageSizeManuallySelected).toBeUndefined();
});

test("creation generation preferences persist through the existing model config repository", async () => {
    let config: AiConfig = structuredClone(defaultConfig), revision = 1;
    const dependencies = { read: async () => ({ config: structuredClone(config), revision, source: "local" as const, health: "ready" as const }), write: async (next: AiConfig, expected: number) => { expect(expected).toBe(revision); config = structuredClone(next); return { saved: true, revision: ++revision }; } };
    const first = createModelConfigRepository(dependencies); await first.hydrate();
    await first.commit({ ...config, creationImageConfirmation: false, creationVideoConfirmation: true, creationImageCount: "3", creationImageOptions: { size: "3:4" }, creationVideoOptions: { videoSeconds: "10" } });
    const second = createModelConfigRepository(dependencies); const result = await second.hydrate();
    expect(result.config).toMatchObject({ creationImageConfirmation: false, creationVideoConfirmation: true, creationImageCount: "3", creationImageOptions: { size: "3:4" }, creationVideoOptions: { videoSeconds: "10" } });
});
