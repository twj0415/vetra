/**
 * 取出可展示的错误文案：Error 且 message 非空时返回 message，否则返回 fallback。
 * 业务失败的类型判断用 ApiError.reason / code，不要解析这里的文案。
 */
export function getErrorMessage<T = string>(error: unknown, fallback: T): string | T {
    return error instanceof Error && error.message ? error.message : fallback;
}
