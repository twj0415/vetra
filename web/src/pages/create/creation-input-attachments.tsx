import { Button, Tooltip } from "antd";
import { FileText, Film, ImageIcon, Music2, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { AssistantCompactAttachment, AttachmentPreview } from "@/components/assistant/assistant-attachments";
import { assistantAttachmentFileKind } from "@/lib/assistant-attachment-files";
import type { AssistantAttachment } from "@/services/api/agent-assistant";
import type { CreationInputUpload, useCreationInput } from "./use-creation-input";

function InputAttachment({ attachment, upload, disabled, onRemove, onRetry }: {
    attachment?: AssistantAttachment;
    upload?: CreationInputUpload;
    disabled?: boolean;
    onRemove: () => void;
    onRetry: () => void;
}) {
    // Keep the local preview and card mounted when its upload becomes a saved attachment.
    const [file] = useState(upload?.file);
    const [localUrl, setLocalUrl] = useState("");
    const [showProgress, setShowProgress] = useState(false);
    const pending = Boolean(upload && !upload.attachment && !upload.error);
    useEffect(() => {
        if (!file || assistantAttachmentFileKind(file) !== "image") return;
        const url = URL.createObjectURL(file);
        setLocalUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [file]);
    useEffect(() => {
        setShowProgress(false);
        if (!pending) return;
        const timer = setTimeout(() => setShowProgress(true), 400);
        return () => clearTimeout(timer);
    }, [pending]);
    const ready = attachment || upload?.attachment;
    const name = ready?.name || upload!.file.name;
    const kind = ready?.kind || assistantAttachmentFileKind(upload!.file) || "file";
    const Icon = kind === "image" ? ImageIcon : kind === "video" ? Film : kind === "audio" ? Music2 : FileText;
    const preview = localUrl ? <img src={localUrl} alt={name} /> : ready ? <AttachmentPreview attachment={ready} compact /> : <Icon size={22} aria-hidden />;
    const expanded = localUrl ? <img src={localUrl} alt={name} /> : ready && kind !== "file" ? <AttachmentPreview attachment={ready} /> : undefined;
    const progressText = upload?.progress === 100 ? "正在保存素材" : upload?.progress == null ? "正在上传" : `正在上传 ${upload.progress}%`;
    const feedback = upload?.error ? <Tooltip title={`上传失败：${upload.error}，点击重试`}>
        <Button type="text" size="small" className="creation-attachment-retry" aria-label={`重试导入 ${name}`} disabled={disabled} onClick={onRetry} icon={<RotateCcw size={13} aria-hidden />}><span>重试</span></Button>
    </Tooltip> : pending && showProgress ? <Tooltip title={progressText}>
        <span className="creation-attachment-progress" role="progressbar" aria-label={`${name} ${progressText}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={upload?.progress ?? undefined}>
            <span style={{ width: `${upload?.progress ?? 25}%` }} />
        </span>
    </Tooltip> : undefined;
    return <AssistantCompactAttachment name={name} kind={kind} preview={preview} expanded={expanded} feedback={<>
        {feedback}
        {upload?.error ? <span className="sr-only" role="alert">{name} 上传失败：{upload.error}，可重试或移除。</span> : null}
    </>} onRemove={onRemove} removeDisabled={disabled} />;
}

export function CreationInputAttachments({ input, disabled }: { input: Pick<ReturnType<typeof useCreationInput>, "attachments" | "uploads" | "attachmentPosition" | "setAttachments" | "retry" | "removeUpload">; disabled?: boolean }) {
    const items = [
        ...input.attachments.map(attachment => ({ order: input.attachmentPosition(attachment.resourceId), attachment, upload: undefined as CreationInputUpload | undefined })),
        ...input.uploads.map(upload => ({ order: upload.order, attachment: undefined as AssistantAttachment | undefined, upload })),
    ].sort((left, right) => left.order - right.order);
    if (!items.length) return null;
    return <div className="canvas-assistant-attachments assistant-attachments-compact thin-scrollbar creation-input-attachments">{items.map(item => <InputAttachment key={item.order} attachment={item.attachment} upload={item.upload} disabled={disabled}
        onRemove={() => { if (disabled) return; if (item.upload) input.removeUpload(item.upload.id); else input.setAttachments(attachments => attachments.filter(attachment => attachment.resourceId !== item.attachment!.resourceId)); }}
        onRetry={() => { if (!disabled && item.upload) input.retry(item.upload.id); }} />)}</div>;
}
