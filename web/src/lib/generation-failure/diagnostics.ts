import type { GenerationFailureContext, GenerationFailureDiagnostics, GenerationFailureExplanation } from "./types";
import { sanitizeDebugId, sanitizeProviderCode, sanitizeProviderText } from "./sanitize";

// 排查信息：只格式化已脱敏的证据，供详情弹窗分组展示和复制给支持人员。
export function formatGenerationDiagnostics(explanation: GenerationFailureExplanation, context: GenerationFailureContext = {}) {
    const evidence = context.failureDiagnostics;
    const taskId = sanitizeDebugId(context.taskId) || sanitizeDebugId(explanation.taskId);
    const requestId = sanitizeDebugId(evidence?.requestId) || sanitizeDebugId(explanation.requestId);
    const model = sanitizeProviderCode(evidence?.input?.model || context.model || "");
    const createdAt = context.createdAt ? formatGenerationDiagnosticTimestamp(context.createdAt) : "";
    const lines = [
        "排查信息版本：2",
        `原因：${sanitizeProviderText(explanation.reason)}`,
        explanation.action ? `下一步：${sanitizeProviderText(explanation.action)}` : "",
        `类别：${explanation.category}`,
        explanation.category === "local_credential" ? `失败阶段：读取本地算力凭据${explanation.summary?.includes("尚未提交生成") ? "（尚未提交生成）" : ""}` : "",
        `错误来源：${explanation.category === "local_credential" ? "本地算力连接" : explanation.category === "local_disk_full" ? "本地磁盘写入" : explanation.category === "local_storage" ? "本地任务存储" : ({ local_validation: "本地参数校验", upstream_http: "上游 HTTP 响应", upstream_response: "上游业务响应", local_result: "本地结果处理", local_response: "本地响应大小限制", reference_upload: "参考素材上传", client_result: "画布应用结果", unknown: "未记录" } as Record<string, string>)[evidence?.source || "unknown"] || "未记录"}`,
        `错误摘要：${sanitizeProviderText(evidence?.summary || context.errorSummary || explanation.summary || "") || "未记录"}`,
        evidence && ["upstream_http", "upstream_response", "reference_upload"].includes(evidence.source) && sanitizeProviderCode(evidence.providerCode || "") ? `${evidence.source === "reference_upload" ? "存储返回代码" : "上游代码"}：${sanitizeProviderCode(evidence.providerCode || "")}` : "",
        evidence?.httpStatus && Number.isInteger(evidence.httpStatus) && evidence.httpStatus >= 100 && evidence.httpStatus <= 599 ? `HTTP 状态：${evidence.httpStatus}` : "",
        !evidence?.httpStatus && explanation.httpStatus ? `HTTP 状态：${explanation.httpStatus}` : "",
        sanitizeProviderCode(evidence?.param || "") ? `参数：${sanitizeProviderCode(evidence?.param || "")}` : "",
        sanitizeProviderText(evidence?.stage || context.stage || "") ? `失败阶段：${sanitizeProviderText(evidence?.stage || context.stage || "")}` : "",
        taskId ? `任务 ID：${taskId}` : "",
        `请求 ID：${requestId || "未记录"}`,
        sanitizeDebugId(evidence?.providerTaskId) ? `上游任务 ID：${sanitizeDebugId(evidence?.providerTaskId)}` : "",
        sanitizeDebugId(context.providerRequestId) ? `服务端关联 ID：${sanitizeDebugId(context.providerRequestId)}` : "",
        model ? `模型：${model}` : "",
        evidence?.version ? `运行版本：${diagnosticToken(evidence.version)} (${diagnosticToken(evidence.platform || "")})` : "",
        evidence?.executionResult ? `生成执行：${evidence.executionResult === "completed" ? "完成" : evidence.executionResult === "pending" ? "等待回查" : evidence.executionResult === "failed" ? "未完成" : "未知"}` : "",
        ...formatExecutionEvidence(evidence),
        createdAt ? `任务创建时间：${createdAt}` : "",
        ...[["错误记录时间", evidence?.capturedAt], ["任务结束时间", context.completedAt], ["任务更新时间", context.updatedAt]].flatMap(([label, value]) => {
            const timestamp = value ? formatGenerationDiagnosticTimestamp(value) : "";
            return timestamp ? [`${label}：${timestamp}`] : [];
        }),
    ].filter(Boolean);
    return lines.join("\n");
}

export function formatExecutionEvidence(evidence?: GenerationFailureDiagnostics): string[] {
    const lines: string[] = [];
    const number = (n: number | undefined) => Number.isSafeInteger(n) && n! >= 0 ? String(n) : "未知";
    const input = evidence?.input;
    if (input) {
        lines.push(`任务配置（协议可能转换或省略）：协议=${diagnosticToken(input.protocol)}，模型=${diagnosticToken(input.model)}，尺寸=${diagnosticToken(input.size)}，质量=${diagnosticToken(input.quality)}，数量=${diagnosticToken(input.count)}`);
        lines.push(`输入统计：提示词 ${number(input.promptChars)} 字；图片/视频/音频 ${number(input.imageCount)}/${number(input.videoCount)}/${number(input.audioCount)}`);
        if (input.imageLimitsRecorded) lines.push(`本地参考图限制：最多 ${number(input.maxImages)} 张，单图字节上限=${number(input.maxImageBytes)}（字节上限为 0 表示未设置大小限制）`);
        input.images?.slice(0, 16).forEach((media, i) => lines.push(`参考图 ${i + 1}：${number(media.width)}×${number(media.height)}，${number(media.bytes)} 字节`));
    }
    const outcomes: Record<string, string> = { response_received: "收到响应（业务结果另判）", transport_error: "传输或读取失败", not_dispatched: "请求未发送", http_error: "HTTP 错误", cancelled: "取消", timeout: "超时", business_error: "业务错误", response_limit: "本地响应大小限制" };
    const phases: Record<string, string> = { connect: "建立连接", tls: "TLS 握手", request: "发送请求", response_wait: "等待响应", response: "读取响应" };
    const routes: Record<string, string> = { direct: "直连", proxy: "代理" };
    const preparationOperations: Record<string, string> = { reference_create: "申请素材上传", reference_put: "上传素材文件", reference_complete: "确认素材上传" };
    evidence?.requests?.slice(0, 8).forEach((request, i) => {
        lines.push(`请求 ${i + 1}：${preparationOperations[request.operation] || sanitizeProviderCode(request.operation)}；${outcomes[request.outcome] || "未知"}；已发起=${request.dispatched === true ? "是" : "否"}；HTTP=${number(request.httpStatus)}；ID=${sanitizeDebugId(request.requestId) || "未记录"}；耗时=${number(request.durationMs)}ms`);
        lines.push(`请求 ${i + 1} 字节：请求体大小=${number(request.requestBytes)}（不代表已发送）；响应声明=${number(request.declaredResponseBytes)}；已读=${number(request.receivedBytes)}；响应上限=${number(request.responseLimitBytes)}`);
        if (phases[request.transportPhase || ""]) lines.push(`请求 ${i + 1} 连接：${routes[request.transportRoute || ""] || "未记录"}；阶段=${phases[request.transportPhase!]}`);
        if (request.startedAt) lines.push(`请求 ${i + 1} 时间：${formatGenerationDiagnosticTimestamp(request.startedAt)}`);
        if (sanitizeProviderCode(request.providerCode || "")) lines.push(`请求 ${i + 1} 上游代码：${sanitizeProviderCode(request.providerCode || "")}`);
        if (request.summary) lines.push(`请求 ${i + 1} 摘要：${sanitizeProviderText(request.summary)}`);
    });
    if (evidence?.omittedRequests) lines.push(`中间请求省略：${number(evidence.omittedRequests)}`);
    return lines;
}

export function diagnosticToken(value?: string): string {
    return value && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(value) && !value.includes("://") && !/(?:bearer|api[_-]?key|secret|token|sk-|^[a-z]:[\\/]|\/(?:Users|home|private|tmp|var|Volumes|mnt|media|run|root|opt|srv|etc)\/)/i.test(value) ? value : "未记录";
}

export type GenerationDiagnosticSection = { title: string; rows: Array<{ label: string; value: string }> };

// 原因和下一步已在详情提示区展示，版本号只供支持人员核对；分组视图跳过这三行，复制文本仍保留。
export const DIAGNOSTIC_ROWS_SHOWN_ELSEWHERE = new Set(["排查信息版本", "原因", "下一步"]);

export const diagnosticDateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});

export function formatGenerationDiagnosticTimestamp(value: string) {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? diagnosticDateTimeFormatter.format(timestamp) : "";
}

export function sanitizeGenerationDiagnosticText(value: string) {
    return sanitizeProviderText(value);
}

/** 把 formatGenerationDiagnostics 的“标签：值”行按概要、输入、各次请求和时间分组，供详情界面分栏展示。 */
export function generationDiagnosticSections(diagnostics: string): GenerationDiagnosticSection[] {
    const sections: GenerationDiagnosticSection[] = [];
    const add = (title: string, label: string, value: string) => {
        let section = sections.find((item) => item.title === title);
        if (!section) sections.push((section = { title, rows: [] }));
        section.rows.push({ label, value });
    };
    for (const line of diagnostics.split("\n")) {
        const separator = line.indexOf("：");
        if (separator <= 0) continue;
        const label = line.slice(0, separator);
        const value = line.slice(separator + 1);
        if (DIAGNOSTIC_ROWS_SHOWN_ELSEWHERE.has(label)) continue;
        const request = /^请求 (\d+)(?: (.+))?$/.exec(label);
        if (request) add(`请求 ${request[1]}`, request[2] || "概况", value);
        else if (label === "中间请求省略") add("其他请求", "已省略", value);
        else if (/^(?:任务配置|输入统计|本地参考图限制|参考图 \d+)/.test(label)) add("输入", label.replace(/（[^）]*）$/, ""), value);
        else if (/^(?:任务创建|错误记录|任务结束|任务更新)时间$/.test(label)) add("时间", label, value);
        else add("概要", label, value);
    }
    return sections;
}
