import { useEffect, useState } from "react";

import { CanvasNodeBackgroundRemovalDialog, type CanvasImageBackgroundRemovalPayload } from "@/components/canvas/canvas-node-background-removal-dialog";
import { CanvasNodeRegionEditDialog, type CanvasImageRegionEditPayload } from "@/components/canvas/canvas-node-region-edit-dialog";
import { CanvasNodeTextEditDialog, type CanvasImageTextEditPayload } from "@/components/canvas/canvas-node-text-edit-dialog";
import { CanvasNodeUpscaleDialog, type CanvasImageUpscaleParams } from "@/components/canvas/canvas-node-upscale-dialog";
import { canvasImageNodeDimensions, withSourceImageSize } from "@/lib/canvas/canvas-reference-image-size";
import type { ImageTextLine } from "@/lib/canvas/image-text-edit";
import type { CanvasNodeData } from "@/types/canvas";
import type { AiConfig } from "@/stores/use-config-store";
import { resolveImageUrl } from "@/services/image-storage";

export type CanvasProjectMediaDialogsProps = {
    upscaleNode: CanvasNodeData | null;
    onCloseUpscale: () => void;
    onUpscale: (node: CanvasNodeData, params: CanvasImageUpscaleParams) => void;
    regionEditNode: CanvasNodeData | null;
    onCloseRegionEdit: () => void;
    onRegionEdit: (node: CanvasNodeData, payload: CanvasImageRegionEditPayload) => void;
    textEditNode: CanvasNodeData | null;
    onCloseTextEdit: () => void;
    onDetectText: (node: CanvasNodeData, model: string, signal: AbortSignal) => Promise<ImageTextLine[]>;
    onTextEdit: (node: CanvasNodeData, payload: CanvasImageTextEditPayload) => void;
    backgroundRemovalNode: CanvasNodeData | null;
    onCloseBackgroundRemoval: () => void;
    onRemoveBackground: (node: CanvasNodeData, payload: CanvasImageBackgroundRemovalPayload) => void;
    config: AiConfig;
};

/** 默认沿用这张图生成时的模型和参数；输出尺寸跟随原图比例，编辑后不会被裁成别的画幅。 */
function nodeImageConfig(config: AiConfig, node: CanvasNodeData): AiConfig {
    const metadata = node.metadata;
    const base = { ...config, model: metadata?.model || config.model, imageModel: metadata?.model || config.imageModel, size: metadata?.size || config.size, quality: metadata?.quality || config.quality, count: String(metadata?.count || config.count) };
    // 弹窗里实际选中的是 imageModel（没有时回退 model），尺寸按同一个模型的选项挑。
    return withSourceImageSize(base, base.imageModel || base.model, canvasImageNodeDimensions(node));
}

export function CanvasProjectMediaDialogs({
    upscaleNode,
    onCloseUpscale,
    onUpscale,
    regionEditNode,
    onCloseRegionEdit,
    onRegionEdit,
    textEditNode,
    onCloseTextEdit,
    onDetectText,
    onTextEdit,
    backgroundRemovalNode,
    onCloseBackgroundRemoval,
    onRemoveBackground,
    config,
}: CanvasProjectMediaDialogsProps) {
    const upscaleImageUrl = useResolvedCanvasImageUrl(upscaleNode);
    const textEditImageUrl = useResolvedCanvasImageUrl(textEditNode);
    const backgroundRemovalImageUrl = useResolvedCanvasImageUrl(backgroundRemovalNode);
    const regionMetadata = regionEditNode?.metadata;

    return (
        <>
            {upscaleNode && upscaleImageUrl ? <CanvasNodeUpscaleDialog dataUrl={upscaleImageUrl} open onClose={onCloseUpscale} onConfirm={(params) => onUpscale(upscaleNode, params)} /> : null}
            {regionEditNode && regionMetadata?.content ? (
                <CanvasNodeRegionEditDialog
                    image={{ url: regionMetadata.content, storageKey: regionMetadata.storageKey }}
                    config={nodeImageConfig(config, regionEditNode)}
                    sourceSize={canvasImageNodeDimensions(regionEditNode)}
                    open
                    onClose={onCloseRegionEdit}
                    onConfirm={(payload) => onRegionEdit(regionEditNode, payload)}
                />
            ) : null}
            {textEditNode && textEditImageUrl ? (
                <CanvasNodeTextEditDialog
                    imageUrl={textEditImageUrl}
                    config={nodeImageConfig(config, textEditNode)}
                    sourceSize={canvasImageNodeDimensions(textEditNode)}
                    open
                    onClose={onCloseTextEdit}
                    onDetect={(model, signal) => onDetectText(textEditNode, model, signal)}
                    onConfirm={(payload) => onTextEdit(textEditNode, payload)}
                />
            ) : null}
            {backgroundRemovalNode && backgroundRemovalImageUrl ? (
                <CanvasNodeBackgroundRemovalDialog
                    imageUrl={backgroundRemovalImageUrl}
                    config={nodeImageConfig(config, backgroundRemovalNode)}
                    sourceSize={canvasImageNodeDimensions(backgroundRemovalNode)}
                    open
                    onClose={onCloseBackgroundRemoval}
                    onConfirm={(payload) => onRemoveBackground(backgroundRemovalNode, payload)}
                />
            ) : null}
        </>
    );
}

function useResolvedCanvasImageUrl(node: CanvasNodeData | null) {
    const storageKey = node?.metadata?.storageKey || "";
    const content = node?.metadata?.content || "";
    const [url, setUrl] = useState("");

    useEffect(() => {
        let active = true;
        setUrl("");
        if (!storageKey) {
            setUrl(content);
            return () => {
                active = false;
            };
        }

        void resolveImageUrl(storageKey, content, { cacheMiss: true }).then((resolved) => {
            if (active) setUrl(resolved || content);
        }).catch(() => {
            if (active) setUrl(content);
        });
        return () => {
            active = false;
        };
    }, [content, storageKey]);

    return url;
}
