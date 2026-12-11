import { Button } from "antd";
import { CircleAlert, LoaderCircle } from "lucide-react";
import type { AssistantStatusNotice } from "@/lib/assistant-status";
import "./assistant-status-banner.css";

/** 助手不可用时整页唯一的状态提示，放在输入卡片顶部，紧贴被它阻断的输入。 */
export function AssistantStatusBanner({ notice, busy = false, onAction }: { notice: AssistantStatusNotice; busy?: boolean; onAction?: () => void }) {
    return <div className="assistant-status-banner" data-tone={notice.starting ? "info" : "warning"} role="status">
        {notice.starting
            ? <LoaderCircle size={15} className="animate-spin motion-reduce:animate-none" aria-hidden />
            : <CircleAlert size={15} aria-hidden />}
        <span>{notice.text}</span>
        {notice.action && notice.actionLabel && onAction
            ? <Button type="text" size="small" autoInsertSpace={false} loading={notice.action === "retry" && busy} onClick={onAction}>{notice.actionLabel}</Button>
            : null}
    </div>;
}
