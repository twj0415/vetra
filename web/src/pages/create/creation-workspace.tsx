import { Button, Tooltip } from "antd";
import { Pencil } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AIMessageMarkdown } from "@/components/ai/ai-message-markdown";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { GenerationFailureNotice } from "@/components/generation/generation-failure-notice";
import { explainGenerationError } from "@/lib/generation-error";
import { creationResultAssetIds } from "@/lib/canvas/canvas-asset-handoff";
import { useAssetStore } from "@/stores/use-asset-store";
import { displayCreationPrompt } from "./creation-references";
import { creationAttachmentKind } from "./creation-assets";
import { CreationTaskResult, CreationMediaResult } from "./creation-result";
import { CreationCopyButton, CreationMessageTime, CreationReplyActions } from "./creation-reply-actions";
import type { CreationMessage } from "./creation-types";
import type { GenerationTask } from "@/services/api/task-center";
import { formatGenerationElapsed } from "@/lib/generation-task-display";
import { generationTaskPendingDelivery } from "@/lib/generation-delivery-progress";
import { CreationGenerationHeading } from "./creation-progress";

type Props = { item: CreationMessage; shotNumber: number; onRetryFailure: () => void; onCreateVariant: () => void; onEditUserMessage: (text: string) => void; onContinueCanvas: (ids?: string[]) => void; openingCanvas: boolean };

// Existing records remain readable; all new turns are owned by the shared assistant.
export function CreationMessageView({ item, onRetryFailure, onEditUserMessage }: Props) {
    const assets = useAssetStore(state => state.assets);
    const [observedTasks, setObservedTasks] = useState<Record<string, GenerationTask>>({});
    const [now, setNow] = useState(Date.now);
    const urls = item.resultUrls || [];
    const taskIds = item.taskIds || [];
    const batchTasks = taskIds.flatMap(taskId => observedTasks[taskId] ? [observedTasks[taskId]] : []);
    const batchStartedAt = batchTasks.map(task => Date.parse(task.createdAt)).filter(Number.isFinite).reduce((start, value) => Math.min(start, value), Number.POSITIVE_INFINITY);
    const batchInProgress = batchTasks.length < taskIds.length || batchTasks.some(task => task.status === "queued" || task.status === "running" || generationTaskPendingDelivery(task));
    const batchEndTimes = batchTasks.map(task => Date.parse(task.completedAt || task.updatedAt)).filter(Number.isFinite);
    const batchCompletedAt = !batchInProgress && batchTasks.length === taskIds.length && batchEndTimes.length
        ? new Date(Math.max(...batchEndTimes)).toISOString()
        : undefined;
    const batchEndAt = batchInProgress ? now : Date.parse(batchCompletedAt || "");
    const batchElapsed = Number.isFinite(batchStartedAt) && Number.isFinite(batchEndAt)
        ? formatGenerationElapsed(Math.max(0, batchEndAt - batchStartedAt))
        : undefined;
    useEffect(() => {
        if (taskIds.length <= 1 || !batchInProgress) return;
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [batchInProgress, item.id, taskIds.length]);
    const observeTask = useCallback((taskId: string, task?: GenerationTask) => {
        if (!task) return;
        setObservedTasks(current => current[taskId] === task ? current : { ...current, [taskId]: task });
    }, []);
    const ids = creationResultAssetIds(assets, { messageId: item.id, taskIds: item.taskIds || [], resultUrls: urls });
    const explanation = item.error ? explainGenerationError(item.error, { stage: item.generationStage }) : undefined;
    return <article className="creation-chat-turn">
        {item.role === "user" ? <><div className="creation-chat-user">{displayCreationPrompt(item.content, item.references || [])}</div><div className="creation-chat-reply-actions creation-user-actions"><CreationCopyButton text={item.content} label="复制提示词" /><Tooltip title="在新对话中继续"><Button type="text" shape="circle" className="creation-artifact-command" aria-label="在新对话中继续" icon={<Pencil size={16} aria-hidden />} onClick={() => onEditUserMessage(item.content)} /></Tooltip><CreationMessageTime timestamp={item.createdAt} label="发送时间" /></div></> : <div className="creation-chat-answer"><AIMessageMarkdown>{item.content}</AIMessageMarkdown></div>}
        {item.attachments?.map(attachment => <div key={attachment.id} className="creation-chat-hint">附件：{attachment.name || "未命名附件"}{attachment.storageKey && creationAttachmentKind(attachment) === "image" ? <CachedResourceImage storageKey={attachment.storageKey} src={attachment.previewUrl} alt={attachment.name || "附件"} loading="lazy" /> : null}</div>)}
        {explanation ? <GenerationFailureNotice explanation={explanation} onRetry={explanation.blockManualRetry ? undefined : onRetryFailure} /> : null}
        {item.status === "cancelled" ? <p>本轮已停止</p> : null}
        {taskIds.length ? <section className="creation-generation-results" role="group" aria-label="生成结果" data-operation-id={item.clientOperationId}>
            {taskIds.length > 1 && batchInProgress ? <CreationGenerationHeading status="running" elapsed={batchElapsed} /> : null}
            <div className="creation-generation-gallery" data-count={taskIds.length}>{taskIds.map((taskId, index) => <div className="creation-generation-item" key={taskId} role="group" aria-label={taskIds.length > 1 ? `第 ${index + 1} ${item.mode === "video" ? "条" : "张"}作品` : "生成结果"}>
                <CreationTaskResult taskId={taskId} kind={item.mode === "video" ? "video" : "image"} timeSource="task" replyText={item.content} showCopy={taskIds.length === 1} showTiming={taskIds.length === 1} onTaskObserved={observeTask} />
            </div>)}</div>
            {taskIds.length > 1 && !batchInProgress && batchElapsed ? <div className="creation-generation-metadata" aria-label="整组生成耗时">
                <span className="creation-task-elapsed" aria-label={`整组生成耗时 ${batchElapsed}`}>{batchElapsed}</span>
                <CreationMessageTime timestamp={batchCompletedAt} />
            </div> : null}
        </section> : urls.length ? <section className="creation-generation-results" role="group" aria-label="生成结果"><div className="creation-generation-gallery" data-count={urls.length}>{urls.map((url, index) => {
            const asset = assets.find(value => value.id === ids[index]);
            const storageKey = asset && "storageKey" in asset.data ? String(asset.data.storageKey) : /^resource:/.test(url) ? url : undefined;
            return <CreationMediaResult key={url} storageKey={storageKey} url={url} kind={item.mode === "video" ? "video" : "image"} assetId={ids[index]} />;
        })}</div></section> : null}
        {item.role === "assistant" && !item.taskIds?.length && !urls.length ? <CreationReplyActions text={item.content} /> : null}
    </article>;
}
