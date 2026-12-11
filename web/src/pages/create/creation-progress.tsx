import { useEffect, useState } from "react";
import { CreationCopyButton, CreationReplyElapsed } from "./creation-reply-actions";

export function CreationGenerationHeading({ status, startedAt, elapsed }: { status?: "preparing" | "running" | "attention" | "failed" | "cancelled"; startedAt?: string; elapsed?: string }) {
    if (status !== "preparing" && status !== "running") return null;
    return <CreationProgress title={status === "preparing" ? "正在理解需求" : "进行中"} startedAt={startedAt} elapsed={elapsed} />;
}

/** 等待超过这个时长仍没有结果，就补一句"仍在等待"，避免用户以为页面卡住。 */
export const CREATION_SLOW_NOTICE_MS = 20_000;

// 只在给了慢提示时计时；到点后停表，不再每秒重绘。
function useSlowNotice(startedAt: string | undefined, enabled: boolean) {
    const start = Date.parse(startedAt || "");
    const [slow, setSlow] = useState(() => enabled && Number.isFinite(start) && Date.now() - start >= CREATION_SLOW_NOTICE_MS);
    useEffect(() => {
        if (!enabled || !Number.isFinite(start)) { setSlow(false); return; }
        const remaining = CREATION_SLOW_NOTICE_MS - (Date.now() - start);
        if (remaining <= 0) { setSlow(true); return; }
        setSlow(false);
        const timer = window.setTimeout(() => setSlow(true), remaining);
        return () => window.clearTimeout(timer);
    }, [enabled, start]);
    return slow;
}

export function CreationProgress({ title, message, recordId, startedAt, elapsed, slowNotice, showElapsed = true }: { title: string; message?: string; recordId?: string; startedAt?: string; elapsed?: string; slowNotice?: string; showElapsed?: boolean }) {
    const slow = useSlowNotice(startedAt, Boolean(slowNotice && !message));
    const notice = message || (slow ? slowNotice : undefined);
    return <div className="creation-progress">
        <div className="creation-progress-copy">
            <div className="creation-progress-heading">
                <span className="creation-chat-thinking" role="status"><span className="creation-status-dot" aria-hidden /><span className="creation-chat-thinking-label creation-working-label">{title}</span></span>
                {showElapsed ? elapsed ? <span className="creation-task-elapsed" aria-label={`已用时长 ${elapsed}`}>{elapsed}</span> : <CreationReplyElapsed createdAt={startedAt} running label="已用时长" /> : null}
            </div>
            {notice ? <p className="creation-progress-message" role="status">{notice}</p> : null}
        </div>
        {recordId ? <CreationCopyButton text={recordId} label="复制诊断编号" tooltip="复制诊断编号，便于排查问题" failureMessage="复制未成功，请重试" /> : null}
    </div>;
}

export function CreationRecovery({ recordId, message, startedAt, showElapsed }: { recordId?: string; message?: string; startedAt?: string; showElapsed?: boolean }) {
    return <CreationProgress title="连接断了一下，正在确认进度" message={message || "原请求还在确认中，先不要重复提交。"} recordId={recordId} startedAt={startedAt} showElapsed={showElapsed} />;
}
