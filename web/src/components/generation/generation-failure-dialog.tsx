import { Button } from "antd";
import copy from "copy-to-clipboard";
import { Check, Copy } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";

import { AppDialog } from "@/components/ui/product/app-modal";
import { Callout } from "@/components/ui/product/callout";
import { formatGenerationDiagnosticTimestamp, formatGenerationDiagnostics, generationDiagnosticSections, sanitizeGenerationDiagnosticText, type GenerationFailureContext, type GenerationFailureExplanation } from "@/lib/generation-error";
import { formatTaskLog, listTaskLogs, type TaskLog } from "@/services/api/task-center";
import "./generation-failure-dialog.css";

type CopyState = "idle" | "copied" | "failed";

const COPY_NOTES: Record<CopyState, string> = {
    idle: "已脱敏，可直接发给支持人员",
    copied: "已复制，可直接粘贴给支持人员",
    failed: "复制未成功，请选中内容后手动复制",
};

const TASK_LOG_STAGES: Record<string, string> = {
    queued: "排队中",
    submitting: "提交上游",
    submitted: "上游已受理",
    generating: "生成中",
    processing: "处理中",
    submission_unknown: "提交结果待确认",
    completed: "已完成",
    succeeded: "已完成",
    failed: "生成失败",
    cancelled: "已取消",
};

type DisplayTaskLog = { id: string; time: string; level: string; stage: string; message: string };

export function selectUsefulTaskLogs(logs: TaskLog[]): DisplayTaskLog[] {
    const selected = new Map<string, DisplayTaskLog>();
    for (const log of logs) {
        const stage = TASK_LOG_STAGES[log.stage];
        const summary = sanitizeGenerationDiagnosticText(formatTaskLog(log)).trim();
        const message = summary || (log.errorCode ? sanitizeGenerationDiagnosticText(log.errorCode) : "");
        if (!stage && log.level === "info") continue;
        if (!message) continue;
        const key = `${log.level}:${log.stage}:${message}`;
        if (selected.has(key)) continue;
        selected.set(key, {
            id: log.id,
            time: log.createdAt.startsWith("1970-01-01")
                ? ""
                : formatGenerationDiagnosticTimestamp(log.observedAt || log.createdAt),
            level: log.level === "error" ? "错误" : log.level === "warn" ? "提醒" : "记录",
            stage: stage || "任务事件",
            message,
        });
    }
    return [...selected.values()].slice(-8);
}

/** 生成失败详情：提示区写明原因、上游说明和下一步，排查信息分组展示，复制入口固定在底栏。 */
export function GenerationFailureDialog({ open, title, explanation, context, taskId, onClose }: {
    open: boolean;
    title: string;
    explanation: GenerationFailureExplanation;
    context?: GenerationFailureContext;
    taskId?: string;
    onClose: () => void;
}) {
    const headingId = useId();
    const [copyState, setCopyState] = useState<CopyState>("idle");
    const [logs, setLogs] = useState<TaskLog[]>([]);
    const [logsState, setLogsState] = useState<"idle" | "loading" | "loaded" | "failed">("idle");
    useEffect(() => {
        if (!open || !taskId) {
            setLogs([]);
            setLogsState("idle");
            return;
        }
        const controller = new AbortController();
        setLogs([]);
        setLogsState("loading");
        void listTaskLogs(taskId, { signal: controller.signal }).then((items) => {
            if (controller.signal.aborted) return;
            setLogs(items);
            setLogsState("loaded");
        }).catch(() => {
            if (controller.signal.aborted) return;
            setLogsState("failed");
        });
        return () => controller.abort();
    }, [open, taskId]);
    useEffect(() => {
        if (copyState === "idle") return;
        const timer = window.setTimeout(() => setCopyState("idle"), copyState === "failed" ? 5000 : 2000);
        return () => window.clearTimeout(timer);
    }, [copyState]);
    const diagnostics = formatGenerationDiagnostics(explanation, context);
    const usefulLogs = useMemo(() => selectUsefulTaskLogs(logs), [logs]);
    const copyText = [
        diagnostics,
        usefulLogs.length ? `\n任务日志\n${usefulLogs.map((log) => `${log.time} ${log.level} · ${log.stage}：${log.message}`).join("\n")}` : "",
    ].filter(Boolean).join("\n");
    // 弹窗标题是卡片短原因，提示区写完整原因；两者相同时不重复。
    const headline = explanation.reason && explanation.reason !== title ? explanation.reason : undefined;
    const providerMessage = explanation.providerMessage && explanation.providerMessage !== explanation.reason ? explanation.providerMessage : "";
    const copyDiagnostics = async () => {
        try {
            setCopyState((await copy(copyText)) ? "copied" : "failed");
        } catch {
            setCopyState("failed");
        }
    };
    return (
        <AppDialog
            open={open}
            title={title}
            size="wide"
            onClose={onClose}
            footer={<>
                <span className="app-dialog-footer-note" role={copyState === "failed" ? "alert" : "status"}>{COPY_NOTES[copyState]}</span>
                <Button type="primary" icon={copyState === "copied" ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} onClick={() => void copyDiagnostics()}>复制排查信息</Button>
            </>}
        >
            <div className="generation-failure-dialog">
                {headline || explanation.action || providerMessage ? (
                    <Callout tone={explanation.uncertain ? "warning" : "error"} title={headline}>
                        {providerMessage ? <p className="generation-failure-dialog-provider"><span>上游说明</span>{providerMessage}</p> : null}
                        {explanation.action ? <p>{explanation.action}</p> : null}
                    </Callout>
                ) : null}
                <section aria-labelledby={headingId}>
                    <h3 id={headingId} className="generation-failure-dialog-heading">排查信息</h3>
                    <div className="generation-failure-dialog-groups">
                        <section className="generation-failure-dialog-group">
                            <h4 className="generation-failure-dialog-group-title">任务日志</h4>
                            {logsState === "loading" ? <p className="generation-failure-dialog-log-empty">正在读取任务日志</p>
                                : logsState === "failed" ? <p className="generation-failure-dialog-log-empty">任务日志读取失败</p>
                                    : usefulLogs.length ? <ol className="generation-failure-dialog-logs">{usefulLogs.map((log) => <li key={log.id}>
                                        <time>{log.time || "时间未记录"}</time><span className="generation-failure-dialog-log-level">{log.level}</span>
                                        <strong>{log.stage}</strong><span>{log.message}</span>
                                    </li>)}</ol> : <p className="generation-failure-dialog-log-empty">暂无可展示的任务日志</p>}
                        </section>
                        {generationDiagnosticSections(diagnostics).map((section) => (
                            <section key={section.title} className="generation-failure-dialog-group">
                                <h4 className="generation-failure-dialog-group-title">{section.title}</h4>
                                <dl className="generation-failure-dialog-facts">
                                    {section.rows.map((row, index) => <div key={index}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}
                                </dl>
                            </section>
                        ))}
                    </div>
                </section>
            </div>
        </AppDialog>
    );
}
