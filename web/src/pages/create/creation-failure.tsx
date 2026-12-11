import { useState } from "react";
import { Button } from "antd";
import { RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { GenerationFailureDialog } from "@/components/generation/generation-failure-dialog";
import { explainGenerationError } from "@/lib/generation-error";
import { CreationCopyButton } from "./creation-reply-actions";
import { logsPath } from "@/constants/routes";

export function CreationFailure({ recordId, title, message, error, failureSummary, compact = false, confirming = false, busy = false, disabled = false, showRetry = true, retryLabel = "重新生成", onRetry }: { recordId: string; title?: string; message?: string; error?: string; failureSummary?: { reason: string; action: string }; compact?: boolean; confirming?: boolean; busy?: boolean; disabled?: boolean; showRetry?: boolean; retryLabel?: string; onRetry?: () => void }) {
    const [open, setOpen] = useState(false);
    if (compact) {
        const reason = (title || (confirming ? "正在确认结果" : "生成失败")).trim().replace(/[，,。；;：:]+$/u, "");
        const context = { taskId: recordId, errorSummary: error || message || reason };
        const explanation = { ...explainGenerationError(error || message || reason, context), ...failureSummary };
        return <div className="creation-failure is-compact">
            <div className="creation-failure-heading">
                <div className="creation-failure-copy" role={confirming ? "status" : "alert"}>
                    <span>{reason}</span>
                    {message ? <p className="creation-failure-message">{message}</p> : null}
                </div>
            </div>
            <div className="creation-failure-actions" role="group" aria-label="错误操作">
                {!confirming && showRetry && onRetry ? <Button className="creation-failure-retry" size="small" loading={busy} disabled={disabled || busy} onClick={onRetry}>{retryLabel}</Button> : null}
                <Button type="text" size="small" aria-haspopup="dialog" onClick={() => setOpen(true)}>查看详情</Button>
            </div>
            <GenerationFailureDialog open={open} title={reason} explanation={explanation} context={context} onClose={() => setOpen(false)} />
        </div>;
    }
    return <div className="creation-failure">
        <div className="creation-failure-heading">
            <div role={confirming ? "status" : "alert"}><span>{title || (confirming ? "正在确认结果" : "生成失败")}</span>{message ? <p className="creation-failure-message">{message}</p> : null}</div>
            {!confirming && showRetry && onRetry ? <Button type="text" size="small" icon={<RefreshCw size={14} aria-hidden />} loading={busy} disabled={disabled} onClick={onRetry}>{retryLabel}</Button> : null}
        </div>
        <div className="creation-failure-record">
            <span>记录编号：</span><Link to={logsPath(recordId)} aria-label={`查看记录 ${recordId} 的日志`}>{recordId}</Link>
            <CreationCopyButton text={recordId} label="复制记录编号" />
        </div>
    </div>;
}
