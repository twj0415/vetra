import { Image } from "antd";

type CanvasImagePreviewProps = {
    src: string;
    alt?: string;
    onClose: () => void;
};

// 用 PreviewGroup.items 打开预览：不在调用方布局里插入 .ant-image 占位节点，避免打开预览时面板被撑高而整体位移。
export function CanvasImagePreview({ src, alt = "图片", onClose }: CanvasImagePreviewProps) {
    if (!src) return null;

    return (
        <Image.PreviewGroup
            items={[{ src, alt }]}
            preview={{
                open: true,
                movable: true,
                minScale: 0.5,
                maxScale: 12,
                scaleStep: 0.25,
                onOpenChange: (open) => !open && onClose(),
            }}
        />
    );
}
