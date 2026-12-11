import { fitNodeSize } from "@/lib/canvas/canvas-node-size";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeMetadata } from "@/types/canvas";

export type ImageQuarterTurns = 0 | 1 | 2 | 3;
/** 1 为向右转 90°，-1 为向左转 90°，0 为恢复原方向。 */
export type ImageRotationDirection = -1 | 0 | 1;
export type CanvasImageRotation = NonNullable<CanvasNodeMetadata["imageRotation"]>;
export type RotationImage = CanvasImageRotation["original"];

function sameResource(left: RotationImage | undefined, right: Pick<RotationImage, "content" | "storageKey">) {
    if (!left) return false;
    return left.storageKey && right.storageKey ? left.storageKey === right.storageKey : left.content === right.content;
}

/** 节点当前显示的图片仍是旋转记录里的那一张时才认这份记录；替换图片后视为新的原图。 */
export function currentImageRotation(node: CanvasNodeData): CanvasImageRotation | undefined {
    const saved = node.metadata?.imageRotation;
    if (!saved) return undefined;
    const active = saved.quarterTurns === 0 ? saved.original : saved.variants?.[saved.quarterTurns];
    return sameResource(active, { content: node.metadata?.content || "", storageKey: node.metadata?.storageKey }) ? saved : undefined;
}

export function canRotateCanvasImage(node: CanvasNodeData | null | undefined): node is CanvasNodeData {
    if (!node || node.type !== CanvasNodeType.Image) return false;
    const metadata = node.metadata;
    return Boolean(metadata?.content || metadata?.storageKey)
        && !metadata?.locked
        && metadata?.status !== "loading"
        && !metadata?.fileUpload
        && !metadata?.isBatchRoot
        // 分层作品的图层坐标绑定原图方向，旋转会让图层错位。
        && !metadata?.imageLayersWork;
}

export function nextImageQuarterTurns(current: ImageQuarterTurns, direction: ImageRotationDirection): ImageQuarterTurns {
    return direction === 0 ? 0 : (((current + direction + 4) % 4) as ImageQuarterTurns);
}

/** 原地切换旋转结果节点的图片；节点按中心换边，避免旋转后跳位。 */
export function applyCanvasImageRotation(node: CanvasNodeData, rotation: CanvasImageRotation): CanvasNodeData {
    const image = rotation.quarterTurns === 0 ? rotation.original : rotation.variants?.[rotation.quarterTurns];
    if (!image) throw new Error("旋转后的图片资源缺失");
    const currentTurns = currentImageRotation(node)?.quarterTurns || 0;
    const swapped = (rotation.quarterTurns - currentTurns) % 2 !== 0;
    // 用户手动定过尺寸时保留占地、只交换宽高；否则直接算到画布加载图片后会校正成的尺寸
    // （canvas-node-content 的 fitToImage），旋转后不再跳一次，也不多出一步撤销。
    const keepFootprint = Boolean(node.metadata?.manualSize || node.metadata?.freeResize);
    const settled = keepFootprint ? null : fitNodeSize(image.width, image.height);
    const width = settled ? settled.width : swapped ? node.height : node.width;
    const height = settled ? settled.height : swapped ? node.width : node.height;
    return {
        ...node,
        width,
        height,
        position: { x: node.position.x + (node.width - width) / 2, y: node.position.y + (node.height - height) / 2 },
        metadata: {
            ...node.metadata,
            content: image.content,
            storageKey: image.storageKey,
            naturalWidth: image.width,
            naturalHeight: image.height,
            bytes: image.bytes,
            mimeType: image.mimeType,
            previewContent: undefined,
            // 新图片需要重新登记项目素材，不能沿用旧图片的素材 ID。
            assetId: undefined,
            imageRotation: rotation,
        },
    };
}
