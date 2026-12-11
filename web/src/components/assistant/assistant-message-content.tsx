import { Fragment, type ReactNode } from "react";

import type { AssistantContentPart } from "@/services/api/agent-assistant";
import "./assistant-message-content.css";

/** 只渲染正文；可读操作由 AssistantProcess 汇总到正文上方。 */
export function AssistantMessageContent({ parts, reply, renderText, preserveTextIdentity = false }: {
    parts?: AssistantContentPart[];
    reply: string;
    renderText: (text: string, id: string) => ReactNode;
    preserveTextIdentity?: boolean;
}) {
    if (!preserveTextIdentity && parts === undefined) return reply ? <>{renderText(reply, "reply")}</> : null;
    const texts = parts === undefined
        ? reply ? [{ id: "reply", text: reply }] : []
        : parts.filter((part): part is Extract<AssistantContentPart, { type: "text" }> => part.type === "text");
    if (!texts.length) return null;
    // 正文按顺序追加；落盘只改变协议 ID，不应重挂已经显示的正文。
    return <div className="assistant-message-content">{texts.map((part, index) => preserveTextIdentity
        ? <Fragment key={index}>{renderText(part.text, part.id)}</Fragment>
        : renderText(part.text, part.id))}</div>;
}
