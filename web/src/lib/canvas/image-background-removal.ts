import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import type { AiConfig } from "@/stores/use-config-store";

/** 只有声明了透明背景输出能力的图片模型，才会把 background=transparent 发给上游。 */
export function imageModelSupportsTransparentBackground(config: AiConfig, model: string) {
    return Boolean(model) && Boolean(modelCapabilityConfigFor(config, model).image?.transparentBackground.supported);
}

/**
 * subject 为空时保留画面主体；用户可以指定要留下的对象，避免模型误删前景物件。
 * 模型不支持透明输出时改要纯白背景，不让模型画一张假的棋盘格。
 */
export function buildBackgroundRemovalPrompt(subject: string, transparent: boolean) {
    const target = subject.trim() ? `只保留${subject.trim()}` : "只保留画面主体";
    const background = transparent ? "背景输出为完全透明" : "背景替换为干净的纯白色，便于后续抠图";
    return `移除图片背景，${target}。保持主体的完整轮廓、细节、颜色和边缘不变，不要裁切、缩放或移动主体；${background}，不要留下背景残影或描边。`;
}
