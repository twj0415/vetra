import errorCatalog from "../../../../backend/internal/generation/error_catalog.json";

/** 旧网关的审核错误码，仍作为审核失败的兼容标识。 */
export const CONTENT_MODERATION_ERROR_CODE = "sensitive_words_detected";

// 分类、文案、卡片短原因、重试策略、供应商错误码和正文关键词统一来自后端
// error_catalog.json；新增错误码或上游说法只改该文件，Go 加载时校验。
// 分类、文案、卡片短原因、重试策略、供应商错误码和正文关键词统一来自后端
// error_catalog.json；新增错误码或上游说法只改该文件，Go 加载时校验。
export type CatalogCategory = keyof typeof errorCatalog.categories;

export type CatalogEntry = { category?: string; short?: string; reason?: string; action?: string; retryable?: boolean; autoRetry?: boolean; rejected?: boolean; preparation?: boolean; generic?: boolean };

export const CATALOG_CATEGORIES = errorCatalog.categories as Record<CatalogCategory, CatalogEntry & { short: string; reason: string; action: string }>;

export const CATALOG_CODES = errorCatalog.codes as Record<string, CatalogEntry>;

export const CATALOG_KEYWORDS = (errorCatalog.keywords as Array<{ category: CatalogCategory; any: string[] }>).map((group) => ({ category: group.category, any: group.any.map((phrase) => phrase.toLowerCase()) }));

export const CATALOG_FALLBACK = errorCatalog.fallback as { short: string; reason: string; action: string };

export const GENERATION_ERROR_CATEGORIES = Object.keys(CATALOG_CATEGORIES) as CatalogCategory[];

export type GenerationErrorCategory = CatalogCategory;

export type CategoryCopy = { reason: string; action: string };

export const CATEGORY_COPY: Record<GenerationErrorCategory, CategoryCopy> = CATALOG_CATEGORIES;

export const PROVIDER_CODE_CATEGORIES: Record<string, GenerationErrorCategory> = Object.fromEntries(Object.entries(CATALOG_CODES).flatMap(([code, entry]) => (entry.generic ? [] : [[code, entry.category as GenerationErrorCategory]])));

/** 通用包装码只说明“上游报错了”，不据此归类。 */
export function catalogGenericCode(code: string) {
    return Boolean(CATALOG_CODES[normalizeCode(code)]?.generic);
}

/** 字典关键词：普通文字、不区分大小写，与后端 keywordCategory 一致。 */
let keywordsEnabled = true;

/**
 * 在关闭字典关键词的情况下同步执行一次归类，得到“提交与重试判断用”的分类。
 * 归类器是同步的、不会 await，所以模块级开关只影响这一次调用。
 */
export function withoutKeywords<T>(run: () => T): T {
    const previous = keywordsEnabled;
    keywordsEnabled = false;
    try {
        return run();
    } finally {
        keywordsEnabled = previous;
    }
}

export function keywordCategory(message: string): GenerationErrorCategory | "" {
    if (!keywordsEnabled) return "";
    const text = message.toLowerCase();
    if (!text.trim()) return "";
    return CATALOG_KEYWORDS.find((group) => group.any.some((phrase) => text.includes(phrase)))?.category || "";
}

export function normalizeCode(value: string) {
    return value.toLowerCase().trim().replace(/-/g, "_").replace(/\s+/g, "_");
}

export function isModerationCategory(value: string) {
    return value === "moderation_input" || value === "moderation_reference" || value === "moderation_output" || value === CONTENT_MODERATION_ERROR_CODE;
}

export function retryableCategory(category: GenerationErrorCategory) {
    return Boolean(CATALOG_CATEGORIES[category]?.retryable);
}
