import { useEffect, useRef, useState } from "react";
import { Button, Input } from "antd";
import { FileText, LoaderCircle, RefreshCw, RotateCcw, ScanText, WandSparkles } from "lucide-react";

import { ModelPicker } from "@/components/model-picker";
import { Tooltip } from "@/components/ui/base/tooltip";
import { AppDialog } from "@/components/ui/product/app-modal";
import { Callout } from "@/components/ui/product/callout";
import { EmptyState } from "@/components/ui/product/empty-state";
import { withSourceImageSize, type ImageDimensions } from "@/lib/canvas/canvas-reference-image-size";
import { changedImageTextLines, textModelSupportsImages, type ImageTextLine } from "@/lib/canvas/image-text-edit";
import { defaultImageParamsForModel } from "@/lib/model-selection";
import { getErrorMessage } from "@/lib/errors";
import { modelDisplayName, type AiConfig } from "@/stores/use-config-store";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import "./canvas-image-edit-dialog.css";

export type CanvasImageTextEditPayload = {
    lines: ImageTextLine[];
    generationConfig?: Partial<Pick<AiConfig, "model" | "imageModel" | "size" | "quality" | "count">>;
};

type TextEditDialogProps = {
    imageUrl: string;
    open: boolean;
    config: AiConfig;
    /** 原图像素尺寸；换模型后输出尺寸仍跟随原图比例。 */
    sourceSize?: ImageDimensions;
    onClose: () => void;
    /** 用所选文本模型识别图片文字；关闭弹窗时 signal 会中止。 */
    onDetect: (model: string, signal: AbortSignal) => Promise<ImageTextLine[]>;
    onConfirm: (payload: CanvasImageTextEditPayload) => void;
};

type DetectState = { phase: "idle" } | { phase: "loading" } | { phase: "done" } | { phase: "error"; message: string };

export function CanvasNodeTextEditDialog(props: TextEditDialogProps) {
    return props.open && props.imageUrl ? <TextEditor key={props.imageUrl} {...props} /> : null;
}

function TextEditor({ imageUrl, config, sourceSize, onClose, onDetect, onConfirm }: TextEditDialogProps) {
    const detectRef = useRef<AbortController | null>(null);
    const [textModel, setTextModel] = useState(() => config.textModel || config.model);
    const [settings, setSettings] = useState<AiConfig>(() => {
        const model = config.imageModel || config.model;
        return { ...config, model, imageModel: model };
    });
    const [state, setState] = useState<DetectState>({ phase: "idle" });
    const [lines, setLines] = useState<ImageTextLine[]>([]);
    useEffect(() => () => detectRef.current?.abort(), []);

    const textModelName = textModel ? modelDisplayName(config, textModel) : "";
    // 未开启看图能力的文本模型会被上游直接拒绝；提交前拦下，不产生计费请求。
    const visionMissing = Boolean(textModel) && !textModelSupportsImages(config, textModel);
    const changed = changedImageTextLines(lines);
    const loading = state.phase === "loading";

    const detect = async () => {
        if (!textModel || visionMissing || loading) return;
        detectRef.current?.abort();
        const controller = new AbortController();
        detectRef.current = controller;
        setState({ phase: "loading" });
        try {
            const detected = await onDetect(textModel, controller.signal);
            if (controller.signal.aborted) return;
            setLines(detected);
            setState({ phase: "done" });
        } catch (error) {
            if (controller.signal.aborted) return;
            setState({ phase: "error", message: getErrorMessage(error, "文字识别失败，请重试") });
        }
    };
    const updateLine = (index: number, text: string) => setLines((current) => current.map((line, position) => (position === index ? { ...line, text } : line)));
    const submit = () => {
        // 没选图片模型时提交会跳去设置页，改好的文字会丢。
        if (!changed.length || !settings.model) return;
        const { model, quality, count } = settings;
        onConfirm({ lines, generationConfig: { model, imageModel: model, size: settings.size, quality, count } });
    };

    return (
        <AppDialog
            open
            size="wide"
            title="文字编辑"
            subtitle="识别图片里的文字，逐行改写或清空，再生成修改后的新图片"
            maskClosable={false}
            onClose={onClose}
            className="canvas-image-edit-dialog"
            bodyClassName="!p-0"
            footer={
                <>
                    <span className="app-dialog-footer-note">{changed.length && !settings.model ? "请先选择一个图片模型" : changed.length ? `已修改 ${changed.length} 处，原图保持不变` : state.phase === "done" ? "改写文字或清空整行后即可生成" : "先识别图片文字"}</span>
                    <div className="canvas-image-edit-model">
                        <ModelPicker
                            fullWidth
                            config={settings}
                            value={settings.model}
                            capability="image"
                            showConfiguredModelName
                            onChange={(model) => setSettings((current) => withSourceImageSize({ ...current, model, imageModel: model, ...defaultImageParamsForModel(current, model) }, model, sourceSize))}
                        />
                    </div>
                    <CanvasImageSettingsPopover config={settings} placement="topRight" onConfigChange={(key, value) => setSettings((current) => ({ ...current, [key]: value }))} />
                    <Button type="primary" icon={<WandSparkles className="size-4" />} disabled={!changed.length || loading || !settings.model} onClick={submit}>
                        生成修改结果
                    </Button>
                </>
            }
        >
            <div className="canvas-image-edit">
                <section className="canvas-image-edit-stage" aria-label="原图">
                    <img className="canvas-image-edit-preview" src={imageUrl} alt="待编辑图片" draggable={false} />
                </section>
                <aside className="canvas-image-edit-panel" data-canvas-wheel-scroll>
                    <div className="canvas-image-edit-label">识别模型</div>
                    <ModelPicker fullWidth config={config} value={textModel} capability="text" showConfiguredModelName onChange={setTextModel} />
                    {visionMissing ? (
                        <Callout tone="warning" title="这个文本模型没有开启图片输入">
                            请换一个支持看图的文本模型，或在设置里把「{textModelName}」模型能力中「图片引用」的最大参考图片数设为 1 以上。
                        </Callout>
                    ) : (
                        <p className="canvas-image-edit-hint">识别会调用一次{textModelName ? `「${textModelName}」` : "文本模型"}，按该渠道计费。位置描述只用于帮助图片模型定位。</p>
                    )}

                    <div className="canvas-image-edit-label">
                        <span>{state.phase === "done" ? `识别到 ${lines.length} 行` : "图片文字"}</span>
                        {state.phase === "done" || state.phase === "error" ? (
                            <Button size="small" type="text" icon={<RefreshCw className="size-3.5" />} disabled={!textModel || visionMissing} onClick={() => void detect()}>
                                重新识别
                            </Button>
                        ) : null}
                    </div>
                    {state.phase === "idle" ? (
                        <div className="canvas-image-edit-state">
                            <Button icon={<ScanText className="size-4" />} disabled={!textModel || visionMissing} onClick={() => void detect()}>
                                识别文字
                            </Button>
                            {!textModel ? <span>请先选择一个文本模型</span> : null}
                        </div>
                    ) : state.phase === "loading" ? (
                        <div className="canvas-image-edit-state" role="status">
                            <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
                            正在识别图片文字…
                        </div>
                    ) : state.phase === "error" ? (
                        <Callout tone="error" title="识别失败">
                            {state.message}
                        </Callout>
                    ) : lines.length ? (
                        <div className="canvas-text-edit-lines">
                            {lines.map((line, index) => {
                                const lineChanged = line.text.trim() !== line.original;
                                return (
                                    <div key={`${index}:${line.original}`} className={`canvas-text-edit-line${lineChanged ? " is-changed" : ""}`}>
                                        <div className="canvas-text-edit-line-head">
                                            <FileText className="size-3.5 shrink-0" aria-hidden />
                                            <span>
                                                第 {index + 1} 行 · {line.location}
                                            </span>
                                            {lineChanged ? (
                                                <Tooltip title="恢复原文">
                                                    <button type="button" className="canvas-text-edit-reset" aria-label={`恢复第 ${index + 1} 行原文`} onClick={() => updateLine(index, line.original)}>
                                                        <RotateCcw className="size-3.5" />
                                                    </button>
                                                </Tooltip>
                                            ) : null}
                                        </div>
                                        <Input aria-label={`第 ${index + 1} 行文字`} value={line.text} placeholder="留空表示删除这行文字" onChange={(event) => updateLine(index, event.target.value)} />
                                        {lineChanged ? (
                                            <div className="canvas-text-edit-line-original">
                                                原文：<del>{line.original}</del>
                                                {line.text.trim() ? null : " · 将删除并补齐背景"}
                                            </div>
                                        ) : null}
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <EmptyState size="compact" icon={ScanText} title="没有识别到文字" description="换一个文本模型重新识别，或改用区域标注描述修改。" />
                    )}
                </aside>
            </div>
        </AppDialog>
    );
}
