import type { CanvasNodeData } from "@/types/canvas";

const COPY_SUFFIX = /(_copy\d+|\s+Copy)$/i;
const VERSION_SUFFIX = /\s*·\s*([A-Z])\s*$/;
const DEFAULT_MEDIA_TITLE = /^(?:(?:图片|视频|音频)(?:节点)?(?:\s*\d+)?|Generated (?:Image|Video|Audio))$/i;

/**
 * 原地生成是否必须保留节点现有标题。
 *
 * 默认名（“图片节点 1”等）和上一次提示词生成的摘要会随新提示词更新；
 * 用户或助手起过的名字（例如“镜头2-水中挣扎”）必须保留，不能被提示词覆盖。
 */
export function keepsCustomNodeTitle(node?: CanvasNodeData) {
    const title = node?.title?.trim() || "";
    if (!title || DEFAULT_MEDIA_TITLE.test(title)) return false;
    const previousPrompt = String(node?.metadata?.prompt || "").trim();
    if (!previousPrompt) return true;
    return title !== previousPrompt.slice(0, 32) && title !== buildImageGenerationNodeTitle(previousPrompt, node);
}

export function buildImageGenerationNodeTitle(prompt: string, sourceNode?: CanvasNodeData, outputIndex?: number, outputCount = 1) {
    let title = prompt.trim().slice(0, 32) || "Generated Image";
    if (sourceNode) {
        const sourceTitleWithoutVersion = sourceNode.title.replace(VERSION_SUFFIX, "");
        const copySuffix = sourceTitleWithoutVersion.match(COPY_SUFFIX)?.[1] || "";
        const versionLabel = validVersionLabel(sourceNode.metadata?.versionLabel) || sourceNode.title.match(VERSION_SUFFIX)?.[1] || "";
        const titleWithoutVersion = title.replace(VERSION_SUFFIX, "");
        if (copySuffix && !titleWithoutVersion.toLowerCase().endsWith(copySuffix.toLowerCase())) title += copySuffix;
        if (versionLabel && !title.endsWith(` · ${versionLabel}`)) title += ` · ${versionLabel}`;
    }
    if (outputCount > 1 && outputIndex !== undefined) title += ` · ${outputIndex + 1}`;
    return title;
}

function validVersionLabel(value?: string) {
    const normalized = value?.trim().toUpperCase() || "";
    return /^[A-Z]$/.test(normalized) ? normalized : "";
}
