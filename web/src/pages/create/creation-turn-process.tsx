import { AssistantProcess } from "@/components/assistant/assistant-process";
import { DEFAULT_NAMES } from "@/constants/default-names";
import type { ProcessGeneration } from "@/lib/assistant-process-model";
import type { AssistantTurn } from "@/services/api/agent-assistant";
import type { CreationDraftDetail } from "@/services/api/creation-chat";
import { creationLiveParts, creationProcessTools, creationResolvedToolCallIds, type CreationActivity } from "./creation-activity";
import type { CreationBatchProgress } from "./creation-generation-record";

/** 一轮对话发起的全部生成记录，合成一份整组汇总；任一记录作品卡还没回报时不猜进度。 */
export function creationTurnGeneration(turn: AssistantTurn, runs: CreationDraftDetail[], progress: Record<string, CreationBatchProgress>, flags: { submitting: boolean; notStarted: boolean }): ProcessGeneration | undefined {
    if (!turn.generationPreparation) return undefined;
    const active = runs.filter(detail => detail.run.status !== "cancelled");
    const submitted = active.reduce((count, detail) => count + detail.submissions.filter(submission => submission.taskId && !submission.revokedAt).length, 0);
    const reports = active.map(detail => progress[detail.run.id]).filter((item): item is CreationBatchProgress => Boolean(item));
    const batch = submitted && reports.length === active.length && reports.length ? reports.reduce((sum, item) => ({
        total: sum.total + item.total, completed: sum.completed + item.completed, retrieving: (sum.retrieving || 0) + (item.retrieving || 0), failed: sum.failed + item.failed, attention: (sum.attention || 0) + (item.attention || 0), cancelled: sum.cancelled + item.cancelled,
        active: sum.active || item.active,
        startedAt: [sum.startedAt, item.startedAt].filter(Boolean).sort()[0],
        endedAt: [sum.endedAt, item.endedAt].filter(Boolean).sort().at(-1),
    }), { total: 0, completed: 0, failed: 0, cancelled: 0, active: false } as CreationBatchProgress) : undefined;
    return { kind: turn.generationPreparation, submitted, submitting: flags.submitting, notStarted: flags.notStarted, ...(batch ? { batch } : {}) };
}

type CreationTurnProcessProps = {
    turn: AssistantTurn;
    activities: { turnId: string; items: CreationActivity[] };
    /** 模型这一段仍在流式执行。 */
    running: boolean;
    syncing: boolean;
    waitingForAnswer: boolean;
    startedAt?: string;
    generation?: ProcessGeneration;
};

/** 创作页三种模式（文本、图片、视频）共用的执行流程入口；规则全部在 assistant-process-model。 */
export function CreationTurnProcess({ turn, activities, running, syncing, waitingForAnswer, startedAt, generation }: CreationTurnProcessProps) {
    return <AssistantProcess
        parts={creationLiveParts(turn, activities, running)}
        tools={turn.contentParts === undefined ? creationProcessTools(turn, activities) : undefined}
        plan={turn.generationPreparation ? undefined : turn.plan}
        skillRouting={turn.skillRouting}
        loadedSkills={turn.loadedSkills?.map(skill => skill.skillName || DEFAULT_NAMES.skill)}
        resolvedToolCallIds={creationResolvedToolCallIds(turn)}
        running={running}
        syncing={syncing}
        waitingForAnswer={waitingForAnswer}
        outcome={turn.error ? "failed" : turn.cancelled ? "stopped" : undefined}
        startedAt={startedAt}
        completedAt={turn.completedAt}
        animateExit
        generation={generation}
    />;
}
