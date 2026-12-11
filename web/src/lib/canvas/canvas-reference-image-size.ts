// 图生图默认尺寸：节点没有用户明确选择的尺寸时，跟随第一张参考图的宽高比。纯函数。

import { buildImageResolutionOptions, type ImageResolutionOption, type ImageResolutionTier } from "@/lib/image-resolution-tiers";
import { imagePresetValue, imageQualityForSelection, imageQualityForTier, imageResolutionUsesQuality, imageSizePresets, imageTierAvailable } from "@/lib/image-size-presets";
import type { ImageCapabilityConfig } from "@/lib/model-capabilities";
import { mergedImageCapabilityConfig } from "@/lib/model-selection";
import type { AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import { getGenerationResourceNodes } from "./canvas-resource-references";

export type ImageDimensions = { width: number; height: number };
export type ImageSizeSelection = { size: string; quality?: string };
type ImageSizeValues = { size?: string; quality?: string };

// 3% 内视为方图；与参考图横竖方向不一致的比例只在相差 10% 内采用，避免横图落成方图或竖图。
const SQUARE_RATIO = Math.log(1.03);
const NEAR_RATIO = Math.log(1.1);

export function canvasImageNodeDimensions(node: CanvasNodeData | undefined): ImageDimensions | undefined {
    if (node?.type !== CanvasNodeType.Image || (!node.metadata?.content && !node.metadata?.storageKey)) return undefined;
    const natural = node.metadata.naturalWidth && node.metadata.naturalHeight ? { width: node.metadata.naturalWidth, height: node.metadata.naturalHeight } : undefined;
    const dimensions = natural || { width: node.width, height: node.height };
    return validDimensions(dimensions) ? dimensions : undefined;
}

/** 与提示词面板展示的入边顺序一致：取第一张有内容的上游图片。 */
export function canvasReferenceImageDimensions(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const presetRatio = nodes.find((node) => node.id === nodeId)?.metadata?.imagePresetRatio;
    if (presetRatio === "16:9") return { width: 16, height: 9 };
    if (presetRatio === "3:2") return { width: 3, height: 2 };
    for (const node of getGenerationResourceNodes(nodeId, nodes, connections)) {
        if (node.id === nodeId) continue;
        const dimensions = canvasImageNodeDimensions(node);
        if (dimensions) return dimensions;
    }
    return undefined;
}

/**
 * 尺寸未设置、是 auto，或上一次就是按参考图填入时跟随参考图；
 * 用户在图像设置里选过尺寸（imageSizeSource = "user"）时保持原值。
 */
export function followsReferenceImageSize(metadata: CanvasNodeData["metadata"], size: string | undefined) {
    if (metadata?.imageSizeSource === "user") return false;
    if (metadata?.imageSizeSource === "reference" || metadata?.imagePresetRatio) return true;
    const value = (size || "").trim().toLowerCase();
    return !value || value === "auto";
}

/** 按模型（同名模型组）的尺寸选项为参考图挑选宽高比，返回值与尺寸选择器点击预设时提交的字段一致。 */
export function referenceImageSizeSelection(config: AiConfig, model: string, reference: ImageDimensions, current: ImageSizeValues = {}): ImageSizeSelection | undefined {
    if (!validDimensions(reference)) return undefined;
    const profile = mergedImageCapabilityConfig(config, model);
    if (profile.size.parameter === "none") return undefined;
    const target = Math.log(reference.width / reference.height);
    const ratioValues = profile.size.values.filter((value) => Number.isFinite(ratioLog(value)));
    const ratioSelection = () => {
        const ratio = nearestRatio(ratioValues, ratioLog, target);
        return ratio ? { size: ratio } : undefined;
    };
    // 像素协议的比例值（如 1:1）由请求端按质量换算像素；只换比例，避免把高质量请求降成 1K 预设。
    if (profile.size.parameter === "size" && ratioValues.length && !isPixelSize(current.size || profile.size.default)) return ratioSelection();
    const presets = imageSizePresets(profile).filter((preset) => imageTierAvailable(profile, preset.tier) && validDimensions(preset));
    const tier = currentImageTier(profile, presets, current);
    const preset = tier
        ? nearestRatio(
              presets.filter((item) => item.tier === tier),
              (item) => Math.log(item.width / item.height),
              target,
          )
        : undefined;
    // 没有可用预设时退回模型声明的比例值。
    if (!preset) return ratioSelection();
    const selection = presetSelection(profile, preset);
    // 跟随参考图只换宽高比：当前质量是 auto 或没有对应档位时不能顺带改成最低档。
    if (selection.quality && !qualityHasTier(profile, presets, current.quality || profile.quality.default)) delete selection.quality;
    return selection;
}

/** 编辑整张图（区域标注、文字编辑、去除背景）时输出默认跟随原图比例；模型没有可选尺寸时保持原值。 */
export function withSourceImageSize<T extends AiConfig>(config: T, model: string, source: ImageDimensions | undefined): T {
    if (!source) return config;
    const selection = referenceImageSizeSelection(config, model, source, { size: config.size, quality: config.quality });
    return selection ? { ...config, ...selection } : config;
}

function qualityHasTier(profile: ImageCapabilityConfig, presets: ImageResolutionOption[], quality?: string) {
    const value = (quality || "").trim();
    if (!value) return false;
    const tiers = [...new Set(presets.map((preset) => preset.tier))];
    if (profile.size.parameter === "aspect_ratio" && imageResolutionUsesQuality(profile)) return tiers.some((tier) => imageQualityForTier(profile, tier) === value);
    return tiers.some((tier) => tier === value.toLowerCase());
}

/** 参考图比例不标准时取最接近的：优先横竖方向一致或相差 10% 内的比例，都没有时取整体最接近的。 */
function nearestRatio<T>(items: T[], logRatio: (item: T) => number, target: number): T | undefined {
    let preferred: { item: T; distance: number } | undefined;
    let fallback: { item: T; distance: number } | undefined;
    for (const item of items) {
        const value = logRatio(item);
        const distance = Math.abs(value - target);
        if (!Number.isFinite(distance)) continue;
        if (!fallback || distance < fallback.distance) fallback = { item, distance };
        const accepted = distance <= NEAR_RATIO || orientation(value) === orientation(target);
        if (accepted && (!preferred || distance < preferred.distance)) preferred = { item, distance };
    }
    return (preferred || fallback)?.item;
}

/** 档位沿用不跟随参考图时会生效的值，只替换宽高比。 */
function currentImageTier(profile: ImageCapabilityConfig, presets: ImageResolutionOption[], current: ImageSizeValues): ImageResolutionTier | undefined {
    const tiers = [...new Set(presets.map((preset) => preset.tier))];
    if (profile.size.parameter === "aspect_ratio" && imageResolutionUsesQuality(profile)) {
        const quality = current.quality || profile.quality.default;
        const tier = tiers.find((value) => imageQualityForTier(profile, value) === quality);
        if (tier) return tier;
    } else if (profile.size.parameter === "aspect_ratio" && !profile.quality.supported) {
        const tier = (current.quality || "").trim().toLowerCase();
        const matched = tiers.find((value) => value === tier);
        if (matched) return matched;
    }
    const sizeTier = (size?: string) => {
        if (!size) return undefined;
        const tier = (presets.find((preset) => imagePresetValue(profile, preset) === size) || buildImageResolutionOptions([size])[0])?.tier;
        return tier && tiers.includes(tier) ? tier : undefined;
    };
    return sizeTier(current.size) || sizeTier(profile.size.default) || tiers[0];
}

function presetSelection(profile: ImageCapabilityConfig, preset: ImageResolutionOption): ImageSizeSelection {
    const selection: ImageSizeSelection = { size: imagePresetValue(profile, preset) };
    if (profile.size.parameter === "aspect_ratio") {
        const quality = imageQualityForSelection(profile, preset.tier);
        if (quality) selection.quality = quality;
    }
    return selection;
}

function ratioLog(value: string) {
    const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
    if (!match) return Number.NaN;
    const width = Number(match[1]);
    const height = Number(match[2]);
    return width > 0 && height > 0 ? Math.log(width / height) : Number.NaN;
}

function isPixelSize(value?: string) {
    return /^\d+\s*[x×]\s*\d+$/i.test((value || "").trim());
}

function orientation(logRatio: number) {
    return Math.abs(logRatio) <= SQUARE_RATIO ? 0 : Math.sign(logRatio);
}

function validDimensions(value: ImageDimensions) {
    return Number.isFinite(value.width) && Number.isFinite(value.height) && value.width > 0 && value.height > 0;
}
