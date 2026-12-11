import type { ImageCapabilityConfig } from "@/lib/model-capabilities";

/** GPT Image 2.6 的 GIF 输出：帧数与每帧时长取 OpenAI 官方允许范围，默认值与上游一致。 */
export const GIF_FRAME_COUNT = { min: 2, max: 16, default: 9 } as const;
export const GIF_FRAME_DURATION_MS = { min: 20, max: 2000, default: 200 } as const;
export const GIF_FRAME_COUNT_PRESETS = [4, 6, 9, 12, 16];
export const GIF_FRAME_DURATION_PRESETS_MS = [100, 200, 400, 800];

export type ImageAnimationSettings = {
    imageOutputFormat?: "gif";
    gifFrameCount?: string;
    gifFrameDurationMs?: string;
};

/** 未显式配置能力时，只有 OpenAI Images 协议下的 GPT Image 2.6 系列默认支持 GIF，与后端推断一致。 */
export function isGptImageGifModel(model: string) {
    const name = String(model || "").trim().toLowerCase().split("/").pop() || "";
    return name.startsWith("gpt-image-2.6");
}

export function imageAnimatedGifSupported(profile?: Pick<ImageCapabilityConfig, "animatedGif">) {
    return profile?.animatedGif?.supported === true;
}

function clampFrameValue(raw: string | undefined, range: { min: number; max: number; default: number }) {
    const parsed = Math.round(Number(raw));
    if (!String(raw ?? "").trim() || !Number.isFinite(parsed)) return String(range.default);
    return String(Math.min(range.max, Math.max(range.min, parsed)));
}

/**
 * 只在当前模型支持时保留 GIF 设置，并把帧参数收敛到官方范围。
 * 不支持或未开启时返回全空字段，调用方展开后能清掉节点或旧配置里残留的 GIF 设置。
 */
export function normalizeImageAnimation(profile: ImageCapabilityConfig | undefined, value?: { imageOutputFormat?: string; gifFrameCount?: string; gifFrameDurationMs?: string }): ImageAnimationSettings {
    if (!imageAnimatedGifSupported(profile) || value?.imageOutputFormat !== "gif") return { imageOutputFormat: undefined, gifFrameCount: undefined, gifFrameDurationMs: undefined };
    return {
        imageOutputFormat: "gif",
        gifFrameCount: clampFrameValue(value.gifFrameCount, GIF_FRAME_COUNT),
        gifFrameDurationMs: clampFrameValue(value.gifFrameDurationMs, GIF_FRAME_DURATION_MS),
    };
}

export function gifFrameDurationLabel(milliseconds: number) {
    return `${Number((milliseconds / 1000).toFixed(2))} 秒`;
}

/** 一次循环的大致时长，用于设置面板提示。 */
export function gifLoopSeconds(frameCount?: string, frameDurationMs?: string) {
    const frames = Number(frameCount) || GIF_FRAME_COUNT.default;
    const duration = Number(frameDurationMs) || GIF_FRAME_DURATION_MS.default;
    return Number(((frames * duration) / 1000).toFixed(1));
}
