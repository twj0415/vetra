/** 跨页面复用的枚举标签。同一取值在任何页面都显示同一个词。 */

export type MediaKind = "text" | "image" | "video" | "audio";

export const MEDIA_KIND_LABELS: Record<MediaKind, string> = { text: "文本", image: "图片", video: "视频", audio: "音频" };

/** 未知取值原样返回，便于暴露协议或插件新增的类型。 */
export function mediaKindLabel(value: string): string {
    return MEDIA_KIND_LABELS[value as MediaKind] ?? value;
}
