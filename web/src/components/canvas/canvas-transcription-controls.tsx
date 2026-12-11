import { useEffect, useRef, useState } from "react";
import { Button } from "antd";
import {
    attachLocalExecutorResult,
    beginLocalExecutorSession,
    isLocalExecutorSessionStop,
    localExecutorFrozenInputKey,
    localExecutorIntentAfterError,
    localExecutorIntentAfterSubmit,
    nextLocalExecutorClientOperationId,
    runOwnedTimelineTranscription,
    type LocalExecutorIntentState,
} from "@/lib/plugins/builtin/editor/local-executor-session";
import type { SrtEntry } from "@/types/timeline";
import { getErrorMessage } from "@/lib/errors";

export function CanvasTranscriptionControls({
    projectId,
    nodeId,
    resourceId,
    disabled,
    onResult,
    onRunningChange,
}: {
    projectId: string;
    nodeId: string;
    resourceId: string | null;
    disabled: boolean;
    onResult: (entries: SrtEntry[]) => void;
    onRunningChange: (running: boolean) => void;
}) {
    const [status, setStatus] = useState("");
    const [running, setRunning] = useState(false);
    const controllerRef = useRef<AbortController | null>(null);
    const intentRef = useRef<LocalExecutorIntentState | null>(null);
    const busyRef = useRef(false);
    const mountedRef = useRef(true);
    const projectRef = useRef(projectId);
    projectRef.current = projectId;
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            controllerRef.current?.abort();
            onRunningChange(false);
        };
    }, [onRunningChange]);

    const transcribe = async () => {
        if (!resourceId || busyRef.current) return;
        busyRef.current = true;
        setRunning(true);
        onRunningChange(true);
        setStatus("排队中…");
        const controller = new AbortController();
        controllerRef.current = controller;
        const session = beginLocalExecutorSession(projectId, { controller, getLiveProjectId: () => projectRef.current });
        const frozenInputKey = localExecutorFrozenInputKey([projectId, nodeId, resourceId]);
        const clientOperationId = nextLocalExecutorClientOperationId(intentRef.current, frozenInputKey);
        const intent = { clientOperationId, frozenInputKey };
        intentRef.current = intent;
        try {
            const { task, result } = await runOwnedTimelineTranscription({
                session,
                resourceId,
                projectId,
                clientOperationId,
                onCreated: (task) => {
                    intentRef.current = localExecutorIntentAfterSubmit(clientOperationId, task, intent);
                },
                onTaskUpdate: (task) => {
                    if (mountedRef.current) setStatus(task.stage || "正在转写…");
                },
            });
            intentRef.current = localExecutorIntentAfterSubmit(clientOperationId, task, intent);
            await attachLocalExecutorResult(session, () => {
                const entries = result.segments.filter((segment) => segment.text.trim() && segment.endMs > segment.startMs).map((segment, index) => ({ ...segment, index: index + 1 }));
                if (!entries.length) {
                    setStatus("没有识别出可用字幕");
                    return;
                }
                onResult(entries);
                setStatus(`已识别 ${entries.length} 条字幕，可编辑后保存或导出 SRT`);
            });
        } catch (error) {
            intentRef.current = localExecutorIntentAfterError(intentRef.current || intent, error);
            if (mountedRef.current && !isLocalExecutorSessionStop(error)) setStatus(getErrorMessage(error, "转写失败"));
        } finally {
            busyRef.current = false;
            if (mountedRef.current) {
                setRunning(false);
                onRunningChange(false);
            }
        }
    };

    return (
        <div className="media-editor-transcription flex flex-col gap-2" style={{ borderColor: "var(--workspace-border)" }}>
            <div className="flex flex-wrap items-center gap-2">
                <Button size="small" disabled={disabled || !resourceId} loading={running} onClick={() => void transcribe()}>
                    自动转写字幕
                </Button>
            </div>
            <p className="text-xs opacity-60">{!resourceId ? "素材上传完成后即可自动转写。" : "使用本地 whisper.cpp 识别，音视频不出本机；转写结果会替换当前字幕草稿。"}</p>
            {status && (
                <p role="status" className="text-xs">
                    {status}
                </p>
            )}
            {running && <p className="text-xs opacity-60">关闭窗口后，转写任务仍会继续，可在任务中心查看。</p>}
        </div>
    );
}
