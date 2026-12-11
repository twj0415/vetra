// 上游文本与排查编号的脱敏规则。只用于展示；分类判断不依赖这里的结果。
export const HTML_BODY = /^\s*(?:<!doctype|<html|<head|<body)/i;

export const URL_PATTERN = /(?:https?:\/\/|data:[a-z0-9.+-]+\/[^;]+;base64,)[^\s"'<>]+/gi;

export const SECRET_PATTERN = /(?:api[_-]?key|secret[_-]?key|access[_-]?token|authorization|bearer|sk-[A-Za-z0-9_-]{8,}|eyJ[A-Za-z0-9_-]{20,})[^\s,;]*/gi;

export const PROMPT_ECHO = /((?:prompt|input|query)\s*[=:：]\s*)(?:"[^"]{0,400}"|'[^']{0,400}'|\S{1,400})/gi;

export const SIGNED_QUERY = /(?:[?&](?:signature|x-amz-signature|x-oss-signature|token|key)=)[^\s&]+/gi;

export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{5,127}$/;

export const UNSAFE_ID = /secret|token|password|apikey|api-key|bearer|sk-/i;

export const DEFAULT_GENERATION_ERROR_MESSAGE = "生成失败。请查看详情后再决定是否重试。";

export function debugIdLine(taskId?: string, requestId?: string) {
    const parts = [sanitizeDebugId(taskId) ? `任务 ${sanitizeDebugId(taskId)}` : "", sanitizeDebugId(requestId) ? `请求 ${sanitizeDebugId(requestId)}` : ""].filter(Boolean);
    return parts.length ? `排查编号：${parts.join(" · ")}` : "";
}

export function joinSentences(...parts: Array<string | undefined>): string {
    const out = parts.map((part) => (part || "").trim().replace(/[。.;；]+$/u, "")).filter(Boolean);
    if (!out.length) return DEFAULT_GENERATION_ERROR_MESSAGE;
    if (out.length === 1) return out[0];
    return `${out.join("。")}。`;
}

export function sanitizeDebugId(value?: string) {
    const text = (value || "").trim();
    if (!text || text.length > 80 || !SAFE_ID.test(text) || UNSAFE_ID.test(text)) return "";
    return text;
}

export function sanitizeProviderCode(value: string) {
    const text = value.trim();
    return /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(text) && !/^(?:sk-|eyJ)|secret|password|bearer/i.test(text) ? text : "";
}

export function sanitizeProviderText(value: string) {
    let text = value.trim();
    text = text.replace(/(?:[a-z]:[\\/]|\\\\|\/(?:Users|home|private|tmp|var|Volumes|mnt|media|run|root|opt|srv|etc)\/)[^\r\n:"'<>]+/gi, "[路径已隐藏]");
    if (!text || HTML_BODY.test(text)) return "";
    // Unstructured messages may echo whole headers or prompts; discard the suffix,
    // since a whitespace-based token matcher cannot know where a secret ends.
    text = text.replace(/(?:authorization|cookie|set-cookie|api[_-]?key|secret[_-]?key|access[_-]?token|refresh[_-]?token|password|prompt|input|query)\s*[=:：][\s\S]*/i, "[已隐藏]");
    text = text.replace(URL_PATTERN, "").replace(SIGNED_QUERY, "").replace(SECRET_PATTERN, "").replace(PROMPT_ECHO, "$1[已隐藏]");
    text = text.replace(/\s+/g, " ").trim();
    if (text.startsWith("{") || text.startsWith("[") || text.startsWith("<")) return "";
    return text.slice(0, 240);
}
