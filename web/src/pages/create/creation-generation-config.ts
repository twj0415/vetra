import { modelCapabilityConfigFor, normalizeImageValue, videoDurationOptions } from "@/lib/model-capabilities";
import { imagePresetValue, imageQualityForTier, imageResolutionUsesQuality, imageSizePresets } from "@/lib/image-size-presets";
import type { AiConfig } from "@/stores/use-config-store";
import type { AssistantGenerationPreferences } from "@/services/api/agent-assistant";
import { backendProviderConfig } from "@/services/api/generation-task";
import { generationContextOptions } from "@/lib/generation-context-options";
import { normalizeImageAnimation } from "@/lib/image-animation";
import { imageParamsForModelSwitch } from "@/lib/model-selection";

export function creationGenerationPreferences(requestId: string, config: AiConfig, count: number, kind: "image" | "video" = "image", imageSizeManuallySelected = false): AssistantGenerationPreferences {
    const preferences: AssistantGenerationPreferences = { requestId, model: config.model, count, options: generationContextOptions(backendProviderConfig(config, kind)) };
    return {
        ...preferences,
        ...(kind === "image" && imageSizeManuallySelected ? { imageSizeManuallySelected: true } : {}),
    };
}

export function creationGenerationConfig(config: AiConfig, kind: "image" | "video", options: Record<string, string> = {}, model = kind === "image" ? config.imageModel : config.videoModel): AiConfig {
    const defaults = kind === "image" ? config.creationImageOptions : config.creationVideoOptions;
    const overrides = { ...defaults, ...options };
    const selected = { ...config, ...overrides, model, count: "1" };
    const capability = modelCapabilityConfigFor(selected, model);
    if (kind === "image" && capability.image) {
        const { size, quality, transparentBackground } = normalizeImageValue(capability.image, selected);
        // GIF 只在当前模型支持时保留；切到不支持的模型后旧的动图选项不会被发送。
        Object.assign(selected, { size, quality, transparentBackground }, normalizeImageAnimation(capability.image, selected));
    }
    if (kind === "video" && capability.video) {
        const profile = capability.video;
        if (!overrides.videoSeconds && !videoDurationOptions(profile).some(value => String(value) === selected.videoSeconds)) selected.videoSeconds = String(profile.duration.default);
        if (!overrides.size && !profile.ratios.includes(selected.size)) selected.size = profile.defaultRatio;
        if (!overrides.vquality && !profile.resolutions.includes(selected.vquality)) selected.vquality = profile.defaultResolution;
    }
    return selected;
}

/**
 * 切换模型后的参数：沿用当前比例、清晰度和时长，新模型不支持的值才回到它的默认值。
 * 默认值只取新模型能力，不叠加上一个模型的创作偏好。
 */
export function creationOptionsForModelSwitch(config: AiConfig, kind: "image" | "video", options: Record<string, string>, fromModel: string, toModel: string): Record<string, string> {
    const base = { ...config, creationImageOptions: {}, creationVideoOptions: {} };
    const current = creationGenerationConfig(config, kind, options, fromModel);
    if (kind === "image") {
        const next = imageParamsForModelSwitch(base, fromModel, toModel, { size: current.size, quality: current.quality, transparentBackground: current.transparentBackground });
        return { size: next.size, quality: next.quality, transparentBackground: next.transparentBackground };
    }
    const profile = modelCapabilityConfigFor(creationGenerationConfig(base, kind, {}, toModel), toModel).video;
    const carried: Record<string, string> = {};
    if (profile) {
        if (current.size && profile.ratios.includes(current.size)) carried.size = current.size;
        if (current.vquality && profile.resolutions.includes(current.vquality)) carried.vquality = current.vquality;
        if (current.videoSeconds && videoDurationOptions(profile).some((value) => String(value) === current.videoSeconds)) carried.videoSeconds = current.videoSeconds;
        if (profile.generateAudio.supported && current.videoGenerateAudio) carried.videoGenerateAudio = current.videoGenerateAudio;
        if (profile.watermark.supported && current.videoWatermark) carried.videoWatermark = current.videoWatermark;
    }
    const next = creationGenerationConfig(base, kind, carried, toModel);
    return { size: next.size, videoSeconds: next.videoSeconds, vquality: next.vquality, videoGenerateAudio: next.videoGenerateAudio, videoWatermark: next.videoWatermark };
}

/**
 * 生成参数的一行摘要，例如“1:1 · 2K · 1 张”或“16:9 · 720p · 5 秒”。
 * 输入框底栏和“回答并生成”“仍然生成”共用这一份写法，用户在两处看到的参数说法一致。
 */
export function creationParameterSummary(config: AiConfig, kind: "image" | "video", model: string, options: Record<string, string>, count: number) {
    const live = creationGenerationConfig(config, kind, options, model);
    const image = kind === "image" ? modelCapabilityConfigFor(live, model).image : undefined;
    const preset = image && imageSizePresets(image).find(item => imagePresetValue(image, item) === live.size && (!imageResolutionUsesQuality(image) || imageQualityForTier(image, item.tier) === live.quality));
    const ratio = live.size === "auto" ? "自动" : preset?.ratio || live.size;
    if (kind === "video") return [ratio, live.vquality, live.videoSeconds + " 秒"].filter(Boolean).join(" · ");
    // 动图的帧尺寸交给模型决定，摘要改写帧数，不再显示静态图的比例。
    if (live.imageOutputFormat === "gif") return ["GIF", live.gifFrameCount + " 帧", count + " 张"].join(" · ");
    const tier = preset && image && imageSizePresets(image).some(item => item.tier !== preset.tier) ? preset.tier.toUpperCase() : "";
    return [ratio, tier, count + " 张"].filter(Boolean).join(" · ");
}
