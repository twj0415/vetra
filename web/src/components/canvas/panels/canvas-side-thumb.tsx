import { AlertCircle, AudioLines, FileText, Image as ImageIcon, LoaderCircle, Pencil, Play, Video, Workflow } from "lucide-react";
import type { ReactNode } from "react";

import { CachedResourceImage } from "@/components/cached-resource-image";
import { generationHistoryPreviewImageSrc, generationHistoryPreviewStorageKey } from "@/components/canvas/canvas-generation-history-picker";
import { generationTaskMode } from "@/lib/canvas/canvas-generation-task-sync";
import { canvasNodeVideoPreviewUrl } from "@/lib/canvas/canvas-media-preview";
import type { GenerationTask } from "@/services/api/task-center";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

/**
 * 面板里的小缩略图。视频只显示封面或图标，不在列表里挂解码器。
 */
export function CanvasNodeThumb({ node, className = "" }: { node: CanvasNodeData; className?: string }) {
    const status = node.metadata?.status;
    if (status === "error") return <span className={`canvas-side-thumb is-error ${className}`} aria-hidden><AlertCircle /></span>;
    const icon = nodeTypeIcon(node.type);
    const fallback = <>{icon}</>;
    const imageSource = node.type === CanvasNodeType.Video
        ? canvasNodeVideoPreviewUrl(node)
        : node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Panorama
          ? node.metadata?.previewContent || node.metadata?.content || ""
          : node.metadata?.drawingPreviewUrl || node.metadata?.characterCoverUrl || node.metadata?.folder?.themeCover || "";
    const storageKey = node.type === CanvasNodeType.Image ? node.metadata?.storageKey : undefined;
    return (
        <span className={`canvas-side-thumb ${className}`} aria-hidden>
            {imageSource || storageKey ? <CachedResourceImage storageKey={storageKey} src={imageSource} alt="" loading="lazy" decoding="async" draggable={false} fallback={fallback} loadingFallback={fallback} /> : icon}
            {status === "loading" ? <span className="canvas-side-thumb-overlay"><LoaderCircle className="animate-spin motion-reduce:animate-none" /></span> : node.type === CanvasNodeType.Video && imageSource ? <span className="canvas-side-thumb-overlay"><Play /></span> : null}
        </span>
    );
}

/** 生成任务的结果缩略图；没有预览时按媒体类型给图标。 */
export function CanvasTaskThumb({ task, node, className = "" }: { task?: GenerationTask; node?: CanvasNodeData; className?: string }) {
    if (node && node.metadata?.status !== "loading") return <CanvasNodeThumb node={node} className={className} />;
    const mode = task ? generationTaskMode(task) : "";
    const icon = mode === "video" ? <Video /> : mode === "audio" ? <AudioLines /> : mode === "image" ? <ImageIcon /> : node ? nodeTypeIcon(node.type) : <FileText />;
    const preview = task ? generationHistoryPreviewImageSrc(task) : "";
    const storageKey = task ? generationHistoryPreviewStorageKey(task) : "";
    const running = node?.metadata?.status === "loading" || task?.status === "queued" || task?.status === "running";
    return (
        <span className={`canvas-side-thumb ${className}`} aria-hidden>
            {preview || storageKey ? <CachedResourceImage storageKey={storageKey || undefined} src={preview} alt="" loading="lazy" decoding="async" draggable={false} fallback={icon} loadingFallback={icon} /> : icon}
            {running ? <span className="canvas-side-thumb-overlay"><LoaderCircle className="animate-spin motion-reduce:animate-none" /></span> : null}
        </span>
    );
}

export function nodeTypeIcon(type: string): ReactNode {
    if (type === CanvasNodeType.Image || type === CanvasNodeType.Panorama) return <ImageIcon />;
    if (type === CanvasNodeType.Video) return <Video />;
    if (type === CanvasNodeType.Audio) return <AudioLines />;
    if (type === CanvasNodeType.Drawing) return <Pencil />;
    if (type === CanvasNodeType.Config) return <Workflow />;
    return <FileText />;
}
