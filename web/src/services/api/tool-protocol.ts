import { explainGenerationError } from "@/lib/generation-error";
import type { ResponseFunctionTool } from "@/services/api/image-contracts";

export class ToolProtocolHTTPError extends Error {
    constructor(
        readonly status: number,
        readonly providerCode: string,
        readonly parameter: string,
        readonly providerMessage: string,
        message: string,
    ) {
        super(message);
        this.name = "ToolProtocolHTTPError";
    }
}

export async function readToolProtocolHttpError(response: Response, fallback: string): Promise<ToolProtocolHTTPError> {
    const raw = (await response.text()).slice(0, 16 * 1024);
    let payload: unknown = raw;
    try { payload = JSON.parse(raw); } catch { /* non-JSON upstream error */ }
    const error = payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as { error?: unknown }).error : undefined;
    const fields = error && typeof error === "object" && !Array.isArray(error) ? error as Record<string, unknown> : {};
    const providerCode = typeof fields.code === "string" ? fields.code : typeof fields.type === "string" ? fields.type : "";
    const parameter = typeof fields.param === "string" ? fields.param : typeof fields.parameter === "string" ? fields.parameter : "";
    const providerMessage = typeof fields.message === "string" ? fields.message.slice(0, 2048) : "";
    const message = explainGenerationError({ status: response.status, data: payload, message: fallback }).message;
    return new ToolProtocolHTTPError(response.status, providerCode, parameter, providerMessage, message);
}

export function refusedStrictParameter(error: unknown, parameter: string): boolean {
    if (!(error instanceof ToolProtocolHTTPError) || ![400, 422].includes(error.status)) return false;
    const code = error.providerCode.toLowerCase();
    if (code.includes("schema") || /schema/i.test(error.providerMessage)) return false;
    const normalized = (value: string) => value.toLowerCase().replace(/[\[\]'"\s]/g, ".").replace(/\.+/g, ".").replace(/\.$/, "");
    const leaf = "strict";
    const received = normalized(error.parameter);
    if (received && received !== normalized(parameter) && received !== leaf) return false;
    if ((received === normalized(parameter) || received === leaf) && /^(unsupported_parameter|unknown_parameter|unrecognized_parameter|unexpected_parameter|extra_forbidden)$/.test(code)) return true;
    const message = error.providerMessage.trim();
    if (!message || message.length > 2048 || /schema/i.test(message)) return false;
    const prefix = message.match(/^(unknown|unrecognized|unsupported|unexpected)\s+(parameter|argument|field)\s*[:=]?\s*(.+)$/i);
    if (prefix) {
        const named = prefix[3].trim().replace(/^['"\x60]|['"\x60,.;]$/g, "");
        return normalized(named) === normalized(parameter) || normalized(named) === leaf;
    }
    return /^strict(?:\s+parameter)?(?:\s+is)?\s+(?:not supported|unsupported)[.!]?$/i.test(message);
}

export function compatibleToolDefinitions(tools: ResponseFunctionTool[]): ResponseFunctionTool[] {
    return tools.map(tool => ({ ...tool, function: { ...tool.function, strict: undefined } }));
}

export async function requestWithStrictFallback<T>(
    tools: ResponseFunctionTool[], mode: "strict" | "compatible", protocol: "chat-completion" | "responses" | "claude-api",
    send: (definitions: ResponseFunctionTool[]) => Promise<T>, signal?: AbortSignal,
): Promise<T> {
    if (mode === "compatible") return send(compatibleToolDefinitions(tools));
    const parameters = tools.flatMap((tool, index) => tool.function.strict === true
        ? [protocol === "chat-completion" ? `tools[${index}].function.strict` : `tools[${index}].strict`] : []);
    try { return await send(tools); } catch (error) {
        const parameter = signal?.aborted ? undefined : parameters.find(path => refusedStrictParameter(error, path));
        if (!parameter) throw error;
        console.info("模型工具参数兼容重试", { protocol, parameter: parameters.length > 1 ? "strict" : parameter, attempt: 2, reason: "upstream_rejected_strict" });
        return send(compatibleToolDefinitions(tools));
    }
}
