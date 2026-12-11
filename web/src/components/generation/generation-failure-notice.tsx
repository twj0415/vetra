import { Copy, Eye, RefreshCw } from "lucide-react";
import { useState } from "react";

import { formatGenerationDiagnostics, type GenerationFailureContext, type GenerationFailureExplanation } from "@/lib/generation-error";
import { explainGenerationTaskFailure, generationTaskRetryBlockReason } from "@/lib/generation-task-error";
import type { GenerationTask } from "@/services/api/task-center";

type GenerationFailureNoticeProps = {
    explanation: GenerationFailureExplanation;
    context?: GenerationFailureContext;
    compact?: boolean;
    onRetry?: () => void;
    retryLabel?: string;
    onOpenDetails?: () => void;
    retryDisabled?: boolean;
};

export function GenerationFailureNotice({ explanation, context, compact, onRetry, retryLabel, onOpenDetails, retryDisabled }: GenerationFailureNoticeProps) {
    const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
    const diagnostics = formatGenerationDiagnostics(explanation, context);
    const showRetry = Boolean(onRetry) && !explanation.blockManualRetry && !retryDisabled;
    const copyDiagnostics = async () => {
        try {
            if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(diagnostics);
            } else {
                const copied = fallbackCopy(diagnostics);
                if (!copied) throw new Error("copy failed");
            }
            setCopyState("copied");
            window.setTimeout(() => setCopyState("idle"), 1600);
        } catch {
            setCopyState("failed");
            window.setTimeout(() => setCopyState("idle"), 2200);
        }
    };
    const detailsButton = onOpenDetails ? (
        <button type="button" className={`generation-failure-button${!showRetry ? " is-primary" : ""}`} onClick={(event) => { event.stopPropagation(); onOpenDetails(); }} onMouseDown={(event) => event.stopPropagation()}>
            <Eye className="size-3.5" />
            {explanation.uncertain ? "查看原任务" : "查看详情"}
        </button>
    ) : null;
    const copyButton = diagnostics ? (
        <button type="button" className={`generation-failure-button${!showRetry && !onOpenDetails ? " is-primary" : ""}`} onClick={(event) => { event.stopPropagation(); void copyDiagnostics(); }} onMouseDown={(event) => event.stopPropagation()}>
            <Copy className="size-3.5" />
            {copyState === "copied" ? "已复制" : copyState === "failed" ? "复制失败" : "复制排查信息"}
        </button>
    ) : null;
    const hasSecondaryActions = Boolean(diagnostics) || (showRetry ? Boolean(detailsButton || copyButton) : Boolean(detailsButton && copyButton));
    return (
        <div className={`generation-failure-notice${compact ? " is-compact" : ""}`} role={explanation.uncertain ? "status" : "alert"}>
            <p className="generation-failure-reason">{explanation.reason}</p>
            {explanation.providerMessage && explanation.providerMessage !== explanation.reason ? <p className="generation-failure-provider"><span>上游说明</span>{explanation.providerMessage}</p> : null}
            {explanation.action ? <p className="generation-failure-action">{explanation.action}</p> : null}
            <div className="generation-failure-actions">
                {showRetry ? (
                    <button
                        type="button"
                        className="generation-failure-button is-primary"
                        onClick={(event) => {
                            event.stopPropagation();
                            onRetry?.();
                        }}
                        onMouseDown={(event) => event.stopPropagation()}
                    >
                        <RefreshCw className="size-3.5" />
                        {retryLabel || "重新生成"}
                    </button>
                ) : detailsButton || copyButton}
            </div>
            {hasSecondaryActions ? (
                <details className="generation-failure-more" onClick={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
                    <summary>查看排查信息与操作</summary>
                    {diagnostics ? <pre className="generation-failure-diagnostics">{diagnostics}</pre> : null}
                    <div className="generation-failure-actions">
                        {showRetry ? detailsButton : null}
                        {showRetry || detailsButton ? copyButton : null}
                    </div>
                </details>
            ) : null}
        </div>
    );
}

export function GenerationTaskFailureNotice({ task, compact, onRetry, retryLabel, retryDisabled }: {
    task: GenerationTask;
    compact?: boolean;
    onRetry?: () => void;
    retryLabel?: string;
    retryDisabled?: boolean;
}) {
    const { context, explanation } = explainGenerationTaskFailure(task);
    return <GenerationFailureNotice explanation={explanation} context={context} compact={compact} onRetry={generationTaskRetryBlockReason(task, explanation) ? undefined : onRetry} retryLabel={retryLabel} retryDisabled={retryDisabled} />;
}

function fallbackCopy(value: string) {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "true");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
}
