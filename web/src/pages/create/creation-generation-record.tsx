import { Button } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { creationChatApi, type CreationDraftDetail } from "@/services/api/creation-chat";
import { captureUserScope, userScopeMatches } from "@/lib/user-scope-guard";
import { CreationMediaPending, CreationTaskResult, type CreationContinue } from "./creation-result";
import { CreationReferenceMessage } from "./creation-reference-attachments";
import type { PendingCreationGeneration } from "@/services/assistant-attachments";
import { AssistantMessageAttachments } from "@/components/assistant/assistant-message-attachments";
import { CreationUserMessage } from "./creation-user-message";
import { CreationCopyButton, CreationMessageTime } from "./creation-reply-actions";
import { CreationRecovery } from "./creation-progress";
import { AssistantProcess } from "@/components/assistant/assistant-process";
import type { GenerationTask } from "@/services/api/task-center";
import { GENERATION_RESULT_FETCH_STAGE } from "@/lib/generation-delivery-progress";
import { generationBatchState, generationStateFromTask } from "@/lib/generation-state-view";
import { creationElapsedStart, creationTaskMedia, mergeCreationTask } from "./creation-media-state";

/** 作品卡对外只报整组进度，供上方执行流程显示“生成图片 · 已完成 1/4”；卡片自身渲染不受影响。 */
export type CreationBatchProgress = { total: number; completed: number; /** 已生成、正在取回原文件，还不能显示。 */ retrieving?: number; failed: number; /** 需要用户处理（如存库失败、待核对）。 */ attention?: number; cancelled: number; active: boolean; startedAt?: string; endedAt?: string };
// 状态和耗时统一由执行流程那一行显示：从对话发起时在轮次里，单独记录（找不到原轮次）时由这里自己画同一行。
// 卡片只在失败或需要处理时出文字和按钮；底部只保留结束时间。
type GenerationRecordProps = { /** 上方的对话轮次已显示执行流程，这里不再重复。 */ underProcess?: boolean; onProgress?: (runId: string, progress: CreationBatchProgress) => void; onContinue: CreationContinue; onReuse: (count?: number) => void; onRecovered: (detail: CreationDraftDetail) => void; completedAt?: string; showCopy?: boolean; showPrompt?: boolean; timeSource?: "reply" | "task"; recovering?: boolean; recoveryMessage?: string; recoveryRecordId?: string; /** 用户发出这次生成请求的时间；刷新后没有本地请求时，耗时仍从这里算起。 */ requestStartedAt?: string } & ({ detail: CreationDraftDetail; pending?: PendingCreationGeneration } | { detail?: undefined; pending: PendingCreationGeneration });

export function CreationGenerationRecord({ detail, pending, underProcess = false, onProgress, onContinue, onReuse, onRecovered, completedAt, showCopy = true, showPrompt = !detail?.run.originTurnId, timeSource = detail?.run.originTurnId ? "reply" : "task", recovering = false, recoveryMessage, recoveryRecordId, requestStartedAt }: GenerationRecordProps) {
    const [busy, setBusy] = useState(false), [error, setError] = useState("");
    const [observedTasks, setObservedTasks] = useState<Record<string, GenerationTask>>({});
    const [now, setNow] = useState(Date.now);
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    const state = detail?.run.state || { kind: pending!.kind, prompt: pending!.text, count: pending!.preferences.count, options: pending!.preferences.options, references: pending!.attachments.map(item => item.resourceId) };
    const submissions = detail?.submissions.filter(item => !item.revokedAt).map((submission, index) => ({ submission, index })).sort((left, right) => {
        // Older receipts do not have itemKey. If either side is legacy, keep the
        // server order instead of moving that record behind keyed submissions.
        if (!left.submission.itemKey || !right.submission.itemKey) return left.index - right.index;
        return left.submission.itemKey.localeCompare(right.submission.itemKey);
    }).map(item => item.submission) || [];
    const expectedCount = Math.max(1, detail ? state.count || 1 : pending?.preferences.count || 1, submissions.length);
    // A retained request supplies the original prompt, not the live task state.
    const preparing = !detail && pending;
    const showFrames = !preparing || preparing.phase === "submitting" || preparing.phase === "reconciling" && preparing.requestDispatched;
    const entries = preparing || detail?.run.status === "submitted"
        ? Array.from({ length: expectedCount }, (_, index) => ({ submission: submissions[index], ordinal: index + 1 }))
        : submissions.map((submission, index) => ({ submission, ordinal: index + 1 }));
    const taskIds = submissions.flatMap(item => item.taskId ? [item.taskId] : []);
    const shouldShowResults = entries.length > 0;
    const entryTasks = entries.map(entry => entry.submission?.taskId ? mergeCreationTask(observedTasks[entry.submission.taskId], entry.submission.task) : undefined);
    const summary = summarizeCreationBatch(entryTasks, state.kind);
    const batchTasks = entryTasks.filter((task): task is GenerationTask => Boolean(task));
    const batchInProgress = summary.active > 0 || summary.unknown > 0;
    const overallStatus = preparing ? showFrames ? "running" : "preparing" : batchInProgress ? "running" : summary.attention ? "attention" : summary.failed ? "failed" : summary.cancelled ? "cancelled" : undefined;
    useEffect(() => {
        if (!detail || !batchInProgress) return;
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [batchInProgress, detail?.run.id]);
    const startedAt = pending?.createdAt || requestStartedAt || detail?.run.createdAt;
    // 组里有任务重试时，整组耗时从最近一次重试重新算。
    const batchStartedAt = creationElapsedStart(startedAt, ...batchTasks.map(task => task.retriedAt));
    const batchEndTimes = batchTasks.map(task => Date.parse(task.completedAt || task.updatedAt || "")).filter(Number.isFinite);
    const batchEndAt = batchInProgress ? now : batchTasks.length === expectedCount && batchEndTimes.length ? Math.max(...batchEndTimes) : Number.NaN;
    const progressKey = detail && !preparing ? [detail.run.id, entries.length, summary.retrieving, Number.isFinite(batchStartedAt) ? batchStartedAt : "", summary.completed, summary.failed, summary.cancelled, batchInProgress, Number.isFinite(batchEndAt) && !batchInProgress ? batchEndAt : ""].join("|") : "";
    useEffect(() => {
        if (!progressKey || !detail || !onProgress) return;
        onProgress(detail.run.id, { total: entries.length, completed: summary.completed, retrieving: summary.retrieving, failed: summary.failed, attention: summary.attention, cancelled: summary.cancelled, active: batchInProgress,
            ...(Number.isFinite(batchStartedAt) ? { startedAt: new Date(batchStartedAt).toISOString() } : {}),
            ...(!batchInProgress && Number.isFinite(batchEndAt) ? { endedAt: new Date(batchEndAt).toISOString() } : {}) });
        // progressKey 已覆盖全部依赖；onProgress 由页面稳定提供。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [progressKey]);
    const recover = async () => {
        if (busy || !detail) return;
        const expected = captureUserScope(); setBusy(true); setError("");
        try {
            const next = await creationChatApi.get(detail.run.id);
            if (!alive.current || !userScopeMatches(expected)) return;
            onRecovered(next);
            if (!next.submissions.some(item => item.taskId)) setError("原提交回执尚未完整，请稍后重新读取。");
        } catch { if (alive.current && userScopeMatches(expected)) setError("暂时无法读取原提交回执，请稍后重试。"); }
        finally { if (alive.current && userScopeMatches(expected)) setBusy(false); }
    };
    const observeTask = useCallback((taskId: string, task?: GenerationTask) => {
        if (!task) return;
        setObservedTasks(current => { const next = mergeCreationTask(current[taskId], task)!; return current[taskId] === next ? current : { ...current, [taskId]: next }; });
    }, []);
    // 分析阶段只有总体状态；已决定生成后就显示真实任务的媒体框。
    const pendingTitle = recovering || pending?.phase === "reconciling" ? "正在确认生成进度"
        : pending?.phase === "preparing" ? "正在理解你的需求"
        : pending?.phase === "submitting" ? `正在提交${state.kind === "image" ? "图片" : "视频"}任务`
        : "正在提交生成任务";
    const promptCopy = showPrompt && (pending?.text ?? state.prompt)?.trim()
        ? <CreationCopyButton text={pending?.text ?? state.prompt ?? ""} label="复制提示词" />
        : null;
    if (detail?.run.status === "cancelled") return null;
    return <article className={`creation-chat-turn creation-generation-record${!detail ? " creation-pending-generation" : ""}`} data-run-id={detail?.run.id} data-generation-request-id={pending?.requestId}>
        {showPrompt ? <div className="creation-chat-user-group">
            {showPrompt ? pending ? <>
                <AssistantMessageAttachments attachments={pending.attachments} />
                <CreationUserMessage text={pending.text} attachments={pending.attachments} skills={pending.skills} />
            </> : <CreationReferenceMessage references={state.references || []} taskId={taskIds[0]} prompt={state.prompt} /> : null}
            {promptCopy ? <div className="creation-user-message-footer">{promptCopy}</div> : null}
        </div> : null}
        {shouldShowResults ? <section className="creation-generation-results" role="group" aria-label={`${state.kind === "image" ? "图片" : "视频"}生成结果`} data-operation-id={detail?.run.id}>
            {preparing && (recovering || preparing.phase === "reconciling") ? <CreationRecovery recordId={recoveryRecordId || preparing.requestId} message={recoveryMessage} startedAt={startedAt} /> : underProcess ? null : !detail ? <AssistantProcess running={false} startedAt={startedAt} generation={{ kind: state.kind, submitted: 0, submitting: true }} /> : <AssistantProcess running={false} startedAt={startedAt}
                generation={{ kind: state.kind, submitted: submissions.filter(item => item.taskId).length, batch: { total: entries.length, completed: summary.completed, retrieving: summary.retrieving, failed: summary.failed, attention: summary.attention, cancelled: summary.cancelled, active: batchInProgress,
                    ...(!batchInProgress && Number.isFinite(batchEndAt) ? { endedAt: new Date(batchEndAt).toISOString() } : {}) } }} />}
                {showFrames ? <div className="creation-generation-gallery" data-count={entries.length}>{entries.map((entry, index) => <div className="creation-generation-item" key={`slot-${entry.ordinal}`} role="group" aria-label={expectedCount > 1 ? `第 ${entry.ordinal} ${(entryTasks[index]?.outputs?.length || 0) > 1 ? "组" : state.kind === "image" ? "张" : "条"}${state.kind === "image" ? "图片" : "视频"}` : "生成结果"} data-submission-id={entry.submission?.id}>
                    {preparing ? <CreationMediaPending kind={state.kind} ratio={state.options?.size} title={pendingTitle} quiet /> : entry.submission?.taskId ? <CreationTaskResult taskId={entry.submission.taskId} runId={detail?.run.id} submissionId={entry.submission.id} initialTask={entryTasks[index]} startedAt={startedAt} kind={state.kind} ratio={state.options?.size} onContinue={onContinue} onEdit={detail ? () => onReuse(1) : undefined} replyCompletedAt={completedAt} timeSource={timeSource} showCopy={showCopy && expectedCount === 1} showTiming={false} showPendingStatus quietPending onTaskObserved={observeTask} /> : <>
                        <CreationMediaPending kind={state.kind} ratio={state.options?.size} title="正在确认任务进度" busy={false} />
                        <div className="creation-generation-receipt" role="status"><span>{error}</span><Button size="small" loading={busy} disabled={!detail} onClick={() => void recover()}>读取结果</Button></div>
                    </>}
                </div>)}</div> : null}
                {!preparing && !batchInProgress && Number.isFinite(batchEndAt) ? <div className="creation-generation-metadata" aria-label="生成结束时间">
                    <CreationMessageTime timestamp={new Date(batchEndAt).toISOString()} label="生成结束时间" />
                </div> : null}
        </section> : detail ? <Button type="text" size="small" onClick={() => onReuse()}>将原生成内容放入输入区</Button> : null}
    </article>;
}

/** 每个未移除的输出都已有浏览器可直接显示的来源：已存入素材库，或结果里带着图片本体（data:）。 */
export function creationTaskDisplayable(task: GenerationTask) {
    const outputs = (task.outputs || []).filter(output => !output.removed);
    const inline = new Set(creationTaskMedia(task).media.filter(item => item.storageKey?.startsWith("resource:") || item.url?.startsWith("data:")).map(item => item.outputIndex));
    return outputs.length > 0 && outputs.every(output => Boolean(output.resourceId) || inline.has(output.outputIndex));
}

export function summarizeCreationBatch(tasks: Array<GenerationTask | undefined>, kind: "image" | "video" = "image") {
    const visibleTasks = tasks.filter(task => !task?.outputs?.length || !task.outputs.every(output => output.removed));
    const removed = tasks.length - visibleTasks.length;
    // 作品能显示才算完成：模型已返回且浏览器已有可用的预览（图片本体或已存入素材库）。
    // 只有上游原始链接时，浏览器未必打得开，要等存库结束；存库失败仍按需处理计入。
    const views = visibleTasks.map(task => {
        if (!task) return undefined;
        const view = generationStateFromTask(task, { mediaKind: kind });
        return task.status === "succeeded" && view?.group === "running" && creationTaskDisplayable(task) ? null : view;
    });
    const batch = generationBatchState(views);
    const attentionTitle = views.find(view => view?.group === "attention")?.title;
    // 模型已返回、浏览器还没有可显示的来源（正在存入素材库）也算“取回中”。
    const retrieving = visibleTasks.filter(task => task?.status === "running" && task.stage === GENERATION_RESULT_FETCH_STAGE
        || task?.status === "succeeded" && !creationTaskDisplayable(task) && generationStateFromTask(task, { mediaKind: kind })?.group === "running").length;
    const generating = batch.running - retrieving;
    const label = removed === tasks.length && removed > 0
        ? "作品已全部移除"
        : batch.completed === visibleTasks.length && visibleTasks.length > 0
            ? "全部完成"
        : visibleTasks.length > 0 && visibleTasks.every(task => !task)
            ? "正在读取每项状态"
        : [
            batch.completed ? `${batch.completed} 项已完成` : "",
            generating ? `${generating} 项正在生成${kind === "image" ? "图片" : "视频"}` : "",
            retrieving ? `${retrieving} 项生成好了，正在取回` : "",
            batch.attention ? batch.attention === 1 && attentionTitle ? attentionTitle : `${batch.attention} 项需处理` : "",
            batch.unknown ? `${batch.unknown} 项状态待确认` : "",
            batch.failed ? `${batch.failed} 项失败` : "",
            batch.cancelled ? `${batch.cancelled} 项已取消` : "",
            removed ? `${removed} 项已移除` : "",
        ].filter(Boolean).join(" · ");
    return { completed: batch.completed, failed: batch.failed, cancelled: batch.cancelled, active: batch.running, retrieving, attention: batch.attention, unknown: batch.unknown, removed, label: label || batch.label };
}
