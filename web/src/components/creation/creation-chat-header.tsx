import type { ReactNode } from "react";
import { Button, Tooltip } from "antd";
import { History, Pencil, Plus } from "lucide-react";

export function CreationChatHeader({ title, editor, onRename, renameDisabled, onHistory, onNew, creating, settings }: {
    title: string;
    editor?: ReactNode;
    onRename?: () => void;
    renameDisabled?: boolean;
    onHistory: () => void;
    onNew: () => void;
    creating?: boolean;
    settings?: ReactNode;
}) {
    return <header className="creation-chat-header">
        <div className={`creation-chat-heading${editor ? " is-editing" : ""}`}>
            {editor || <><h1 title={title}>{title}</h1>{onRename ? <Tooltip title="重命名对话"><Button type="text" size="small" aria-label="重命名当前对话" disabled={renameDisabled} icon={<Pencil size={14} aria-hidden />} onClick={onRename} /></Tooltip> : null}</>}
        </div>
        <nav aria-label="对话操作">
            <Tooltip title="历史对话"><Button type="text" aria-label="历史对话" icon={<History size={17} />} onClick={onHistory} /></Tooltip>
            <Tooltip title="新对话"><Button type="text" aria-label="新对话" icon={<Plus size={17} />} onClick={onNew} loading={creating} /></Tooltip>
            {settings}
        </nav>
    </header>;
}
