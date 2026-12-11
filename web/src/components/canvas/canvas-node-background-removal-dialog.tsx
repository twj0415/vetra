import { useState } from "react";
import { Button, Input } from "antd";
import { Eraser } from "lucide-react";

import { ModelPicker } from "@/components/model-picker";
import { AppDialog } from "@/components/ui/product/app-modal";
import { Callout } from "@/components/ui/product/callout";
import { withSourceImageSize, type ImageDimensions } from "@/lib/canvas/canvas-reference-image-size";
import { imageModelSupportsTransparentBackground } from "@/lib/canvas/image-background-removal";
import { defaultImageParamsForModel } from "@/lib/model-selection";
import { modelDisplayName, type AiConfig } from "@/stores/use-config-store";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import "./canvas-image-edit-dialog.css";

export type CanvasImageBackgroundRemovalPayload = {
    /** 要保留的主体，留空表示画面主体。 */
    subject: string;
    generationConfig?: Partial<Pick<AiConfig, "model" | "imageModel" | "size" | "quality" | "count" | "transparentBackground">>;
};

type BackgroundRemovalDialogProps = {
    imageUrl: string;
    open: boolean;
    config: AiConfig;
    /** 原图像素尺寸；换模型后输出尺寸仍跟随原图比例。 */
    sourceSize?: ImageDimensions;
    onClose: () => void;
    onConfirm: (payload: CanvasImageBackgroundRemovalPayload) => void;
};

export function CanvasNodeBackgroundRemovalDialog(props: BackgroundRemovalDialogProps) {
    return props.open && props.imageUrl ? <BackgroundRemovalEditor key={props.imageUrl} {...props} /> : null;
}

function BackgroundRemovalEditor({ imageUrl, config, sourceSize, onClose, onConfirm }: BackgroundRemovalDialogProps) {
    const [subject, setSubject] = useState("");
    const [settings, setSettings] = useState<AiConfig>(() => {
        const model = config.imageModel || config.model;
        return { ...config, model, imageModel: model, transparentBackground: "true" };
    });
    const transparent = imageModelSupportsTransparentBackground(settings, settings.model);
    const modelName = settings.model ? modelDisplayName(settings, settings.model) : "";
    const submit = () => {
        const { model, quality, count, transparentBackground } = settings;
        onConfirm({ subject: subject.trim(), generationConfig: { model, imageModel: model, size: settings.size, quality, count, transparentBackground } });
    };

    return (
        <AppDialog
            open
            size="wide"
            title="去除背景"
            subtitle="保留主体，生成透明背景的新图片，原图不变"
            onClose={onClose}
            className="canvas-image-edit-dialog"
            bodyClassName="!p-0"
            footer={
                <>
                    <span className="app-dialog-footer-note">{!settings.model ? "请先选择一个图片模型" : transparent ? "结果为透明背景图片" : "当前模型会输出纯白背景"}</span>
                    <div className="canvas-image-edit-model">
                        <ModelPicker
                            fullWidth
                            config={settings}
                            value={settings.model}
                            capability="image"
                            showConfiguredModelName
                            // 换模型时参数回到该模型默认值，透明背景仍保持开启。
                            onChange={(model) => setSettings((current) => withSourceImageSize({ ...current, model, imageModel: model, ...defaultImageParamsForModel(current, model), transparentBackground: "true" }, model, sourceSize))}
                        />
                    </div>
                    <CanvasImageSettingsPopover config={settings} placement="topRight" onConfigChange={(key, value) => setSettings((current) => ({ ...current, [key]: value }))} />
                    <Button type="primary" icon={<Eraser className="size-4" />} disabled={!settings.model} onClick={submit}>
                        去除背景
                    </Button>
                </>
            }
        >
            <div className="canvas-image-edit">
                {/* 棋盘格底与结果的透明区域一致，方便对照 */}
                <section className="canvas-image-edit-stage is-checker" aria-label="原图">
                    <img className="canvas-image-edit-preview" src={imageUrl} alt="待去除背景的图片" draggable={false} />
                </section>
                <aside className="canvas-image-edit-panel" data-canvas-wheel-scroll>
                    <div className="canvas-image-edit-label">要保留的主体</div>
                    <Input.TextArea
                        autoFocus
                        rows={3}
                        maxLength={200}
                        value={subject}
                        placeholder="可选，例如：前景的人物和他手里的包"
                        aria-label="要保留的主体"
                        onChange={(event) => setSubject(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                                event.preventDefault();
                                submit();
                            }
                        }}
                    />
                    <p className="canvas-image-edit-hint">留空时保留画面主体。画面里有多个物体时写清楚要留下哪些，模型更不容易误删。</p>
                    {/* 还没选模型时无从判断是否支持透明背景，不提前提示纯白。 */}
                    {transparent || !settings.model ? null : (
                        <Callout tone="warning" title="当前模型不支持透明背景">
                            {modelName ? `「${modelName}」` : "所选模型"}会把背景换成纯白色。想要真正透明的图片，请换一个支持透明背景的图片模型。
                        </Callout>
                    )}
                </aside>
            </div>
        </AppDialog>
    );
}
