import { useEffect, useRef, useState } from "react";
import { Button, Popover, Tooltip } from "antd";
import copy from "copy-to-clipboard";
import { Check, Copy, Image, Video } from "lucide-react";
import { creationReplyPrompts, type CreationReplyPrompt } from "./creation-reply-prompt";
import { formatGenerationElapsed } from "@/lib/generation-task-display";

const messageDateTimeFormatter = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

export function CreationCopyButton({ text, label = "复制回复", tooltip, failureMessage, className }: { text: string; label?: string; tooltip?: string; failureMessage?: string; className?: string }) {
    const [result, setResult] = useState<"copied" | "failed" | null>(null);
    useEffect(() => {
        if (!result) return;
        const timer = window.setTimeout(() => setResult(null), result === "failed" ? 5000 : 2000);
        return () => window.clearTimeout(timer);
    }, [result]);
    if (!text.trim()) return null;
    const feedback = result === "copied" ? "已复制" : result === "failed" ? failureMessage || (label === "复制记录编号" ? "复制未成功，请选择编号后复制" : "复制未成功，请选择正文后复制") : tooltip || label;
    return <><Tooltip title={feedback} open={result === "failed" ? true : undefined}><Button className={["creation-copy-button", className].filter(Boolean).join(" ")} type="text" shape="circle" aria-label={label} icon={result === "copied" ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} onClick={async () => {
            try {
                setResult(await copy(text) ? "copied" : "failed");
            } catch { setResult("failed"); }
        }} /></Tooltip><span className="sr-only" role="status">{result ? feedback : ""}</span></>;
}

export function CreationMessageTime({ timestamp, label = "回复结束时间" }: { timestamp?: string; label?: string }) {
    if (!timestamp || !Number.isFinite(Date.parse(timestamp))) return null;
    const date = new Date(timestamp);
    return <time className="creation-message-time" dateTime={date.toISOString()} title={`${label}：${date.toString()}`}>{messageDateTimeFormatter.format(date)}</time>;
}

export function CreationReplyElapsed({ createdAt, completedAt, running = false, label = "回复耗时" }: { createdAt?: string; completedAt?: string; running?: boolean; label?: string }) {
    const [now, setNow] = useState(Date.now);
    const start = Date.parse(createdAt || "");
    useEffect(() => {
        if (!running || !Number.isFinite(start)) return;
        setNow(Date.now());
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [running, start]);
    const end = running ? now : Date.parse(completedAt || "");
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
    const elapsed = formatGenerationElapsed(end - start);
    return <span className="creation-task-elapsed" aria-label={`${label} ${elapsed}`}>{elapsed}</span>;
}

function CreationPromptAction({ kind, text, prompts, onCreate }: { kind: "image" | "video"; text: string; prompts: CreationReplyPrompt[]; onCreate: (kind: "image" | "video", prompt: string) => void }) {
    const [open, setOpen] = useState(false);
    const trigger = useRef<HTMLButtonElement>(null);
    const choose = (prompt: string) => { setOpen(false); onCreate(kind, prompt); };
    const label = `用于${kind === "image" ? "图片" : "视频"}`;
    const button = <Tooltip title={label}><Button ref={trigger} type="text" shape="circle" aria-label={label} aria-expanded={prompts.length > 1 ? open : undefined} icon={kind === "image" ? <Image size={16} aria-hidden /> : <Video size={16} aria-hidden />} onClick={prompts.length === 1 ? () => choose(prompts[0].text) : undefined} /></Tooltip>;
    return prompts.length > 1 ? <Popover trigger="click" placement="top" arrow={false} classNames={{ root: "creation-prompt-popover" }} open={open} onOpenChange={setOpen} destroyOnHidden content={<div className="creation-reply-prompts" role="group" aria-label="选择提示词" onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
        <span>选择带入的版本</span>
        {prompts.map((prompt, index) => <Button key={index} autoFocus={index === 0} type="text" onClick={() => choose(prompt.text)}>{prompt.label}</Button>)}
        <Button type="text" onClick={() => choose(text)}>使用完整回复</Button>
    </div>}>{button}</Popover> : button;
}

export function CreationReplyActions({ text, createdAt, completedAt, onCreate }: { text: string; createdAt?: string; completedAt?: string; onCreate?: (kind: "image" | "video", prompt: string) => void }) {
    const prompts = creationReplyPrompts(text);
    return text.trim() || completedAt ? <div className="creation-chat-reply-actions" aria-label="回复操作与时间">{text.trim() ? <><CreationCopyButton text={text} />{onCreate ? <><CreationPromptAction kind="image" text={text} prompts={prompts} onCreate={onCreate} /><CreationPromptAction kind="video" text={text} prompts={prompts} onCreate={onCreate} /></> : null}</> : null}{/* 耗时只在执行流程顶部显示一次；这里只保留结束时间。 */}<CreationMessageTime timestamp={completedAt} /></div> : null;
}
