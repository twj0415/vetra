import { useRef, useState, type KeyboardEvent } from "react";
import { Button, Input } from "antd";
import { Check, MessageCircleQuestion } from "lucide-react";
import type { CreationQuestion, CreationQuestionAnswer } from "@/services/api/agent-assistant";
import { createClientId } from "@/lib/client-id";
import "./assistant-question-card.css";
import { getErrorMessage } from "@/lib/errors";

/**
 * 一道题的选项：单选语义（radiogroup），方向键在组内移动并选中，Tab 只停在选中项。
 * 再点一次已选项可以取消，便于改成只写补充说明。
 * 短选项排成可换行的标签；任一选项带说明时改为整行列表，说明文字才放得下。
 */
export function QuestionChoices({ question, optionId, disabled, onOption }: { question: CreationQuestion; optionId: string; disabled: boolean; onOption: (optionId: string) => void }) {
    const items = useRef<Array<HTMLButtonElement | null>>([]);
    const options = question.options;
    if (!options.length) return null;
    const list = options.some(option => option.description);
    const selected = options.findIndex(option => option.id === optionId);
    const focusable = selected >= 0 ? selected : 0;
    const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
        const last = options.length - 1;
        const target = event.key === "ArrowRight" || event.key === "ArrowDown" ? (index === last ? 0 : index + 1)
            : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index === 0 ? last : index - 1)
            : event.key === "Home" ? 0 : event.key === "End" ? last : -1;
        if (target < 0) return;
        event.preventDefault();
        onOption(options[target].id);
        items.current[target]?.focus();
    };
    return <div role="radiogroup" aria-label={question.question} className={`creation-question-options${list ? " is-list" : ""}`}>
        {options.map((option, index) => <button key={option.id} ref={element => { items.current[index] = element; }} type="button" role="radio" aria-checked={option.id === optionId} tabIndex={index === focusable ? 0 : -1} disabled={disabled}
            onClick={() => onOption(option.id === optionId ? "" : option.id)} onKeyDown={event => onKeyDown(event, index)}>
            {option.id === optionId ? <Check size={14} aria-hidden /> : null}
            <span className="creation-question-option-label">{option.label}{option.recommended === true ? "（推荐）" : ""}</span>
            {option.description ? <small>{option.description}</small> : null}
        </button>)}
    </div>;
}

/** 补充说明：有选项时只占一行，没有选项时它就是回答本身，默认两行。 */
export function QuestionNote({ question, value, disabled, onChange, label = "补充创作要求", placeholder }: { question: CreationQuestion; value: string; disabled: boolean; onChange: (value: string) => void; label?: string; placeholder?: string }) {
    const free = !question.options.length;
    return <Input.TextArea className="creation-question-input" aria-label={label} placeholder={placeholder ?? (free ? "你的回答" : "补充说明（可选）")} value={value} onChange={event => onChange(event.target.value)} maxLength={3000} autoSize={{ minRows: free ? 2 : 1, maxRows: 5 }} disabled={disabled} />;
}

/**
 * hint 只在回答会带来额外后果时传入（例如回答后直接生成、画布里的付费确认），普通澄清不显示说明行。
 * note 写在输入框下方，用来说明回答会被怎样使用。
 */
export function CreationQuestionCard({ question, turnId, answer, disabled, expired, onAnswer, onCancel, cancelDisabled, hint, note, submitLabel = "发送回答" }: { question: CreationQuestion; turnId: string; answer?: CreationQuestionAnswer; disabled: boolean; expired: boolean; onAnswer: (answer: CreationQuestionAnswer, clientRequestId: string) => Promise<void>; onCancel?: () => Promise<void>; cancelDisabled?: boolean; hint?: string; note?: string; submitLabel?: string }) {
    const [optionId, setOptionId] = useState(""), [text, setText] = useState(""), [busy, setBusy] = useState<"answer" | "cancel" | null>(null), [error, setError] = useState("");
    const selected = question.options.find(option => option.id === optionId);
    const submitting = useRef(false);
    const requestId = useRef<string | null>(null);
    const submit = async () => {
        if ((!selected && !text.trim()) || submitting.current || disabled || expired || answer) return;
        submitting.current = true;
        setBusy("answer"); setError("");
        try { await onAnswer({ turnId, questionId: question.id, workItemId: question.workItemId, revision: question.revision, optionId: selected?.id, text: [selected?.label, text.trim()].filter(Boolean).join("；") }, requestId.current ??= createClientId()); }
        catch (cause) { setError(getErrorMessage(cause, "回答未发送，请重试")); }
        finally { submitting.current = false; setBusy(null); }
    };
    const cancel = async () => {
        if (!onCancel || submitting.current || cancelDisabled) return;
        submitting.current = true;
        setBusy("cancel"); setError("");
        try { await onCancel(); }
        catch (cause) { setError(getErrorMessage(cause, "取消追问失败，请重试")); }
        finally { submitting.current = false; setBusy(null); }
    };
    if (answer) {
        // 问题和回答已经显示出来；只有回答改动了任务要求时才多说一句。
        return <div className="creation-question-history"><p>{question.question}</p><p>已回答：{answer.text}</p>{question.decision?.constraintIds.length ? <p>已按此回答更新当前任务的要求。</p> : null}</div>;
    }
    if (question.status === "cancelled") return <div className="creation-question-history"><p>{question.question}</p><p>已取消追问</p></div>;
    if (expired) return <p className="creation-question-history">{question.question}</p>;
    const locked = disabled || busy !== null;
    return <section className="creation-question" aria-label="创作澄清问题">
        <header><MessageCircleQuestion size={18} aria-hidden /><strong>{question.question}</strong></header>
        <div className="creation-question-body">
            {question.reason ? <p className="assistant-question-hint">{question.reason}</p> : null}
            <QuestionChoices question={question} optionId={optionId} disabled={locked} onOption={value => { requestId.current = null; setOptionId(value); }} />
            <QuestionNote question={question} value={text} disabled={locked} onChange={value => { requestId.current = null; setText(value); }} />
            {note ? <p className="assistant-question-hint">{note}</p> : null}
            {error ? <p role="alert" className="assistant-question-error">{error}</p> : null}
        </div>
        <footer>
            {hint ? <span className="assistant-question-hint">{hint}</span> : null}
            {onCancel ? <Button type="text" disabled={cancelDisabled || busy === "answer"} loading={busy === "cancel"} onClick={() => void cancel()}>取消追问</Button> : null}
            <Button className="creation-question-submit" type="primary" disabled={disabled || busy === "cancel" || (!selected && !text.trim())} loading={busy === "answer"} onClick={() => void submit()}>{submitLabel}</Button>
        </footer>
    </section>;
}
