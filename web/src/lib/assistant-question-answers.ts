// 澄清问题的回答在创作页和画布助手里的展示规则：回答已经显示在原问题卡上时，
// 下一轮不再重复一条内容相同的用户消息。
import type { AssistantTurn, CreationQuestionAnswer } from "@/services/api/agent-assistant";

export function markAssistantQuestionsCancelled(turns: AssistantTurn[], turnId: string, questionIds: string[]): AssistantTurn[] {
    return turns.map(turn => turn.turnId === turnId && turn.questions ? {
        ...turn,
        questions: turn.questions.map(question => questionIds.includes(question.id) ? { ...question, status: "cancelled" } : question),
    } : turn);
}

export function preserveAssistantQuestionCancellations(turn: AssistantTurn, previous: AssistantTurn | undefined): AssistantTurn {
    if (!turn.questions || previous?.turnId !== turn.turnId) return turn;
    const cancelledIds = new Set(previous.questions?.filter(question => question.status === "cancelled").map(question => question.id));
    if (!cancelledIds.size) return turn;
    return {
        ...turn,
        questions: turn.questions.map(question => question.status === "waiting_user" && cancelledIds.has(question.id) ? { ...question, status: "cancelled" } : question),
    };
}

/** 回答可能单独提交，也可能随一组一起提交；两种回执都能对回原问题。 */
export function assistantRecordedAnswer(turns: AssistantTurn[], turnId: string, questionId: string): CreationQuestionAnswer | undefined {
    return turns.flatMap(item => item.questionAnswers || (item.questionAnswer ? [item.questionAnswer] : [])).find(answer => answer.turnId === turnId && answer.questionId === questionId);
}

/** 这一轮的用户消息只是复述了问题卡上已经显示的回答。带附件或另写了内容时仍显示。 */
export function assistantAnswerEchoed(turn: AssistantTurn, turns: AssistantTurn[]): boolean {
    // 回答媒体准备的澄清问题会按原文和原素材重新准备：原文已显示在原轮次，回答显示在问题卡上。
    const clarified = turn.generationClarification && turns.find(item => item.turnId === turn.generationClarification!.fromTurnId);
    if (clarified && clarified.userText.trim() === turn.userText.trim()) return true;
    if (turn.attachments?.length) return false;
    // 一组回答已在原问题处汇总展示。
    if (turn.questionAnswers?.length) return true;
    const answer = turn.questionAnswer;
    if (!answer?.optionId) return false;
    const source = turns.find(item => item.turnId === answer.turnId);
    if (!source || source.error || source.cancelled) return false;
    const option = source.questions?.find(item => item.id === answer.questionId)?.options.find(item => item.id === answer.optionId);
    return Boolean(option) && answer.text.trim() === option!.label.trim() && turn.userText.trim() === answer.text.trim();
}
