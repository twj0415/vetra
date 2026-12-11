import { Button, InputNumber, Popover, Slider, Switch } from "antd";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { ChannelModelSelect } from "@/components/channel-model-select";
import { ChoiceGroup, RatioShape } from "@/components/choice-group";
import { ImageSizePicker } from "@/components/image-size-picker";
import { channelModelOptions } from "@/lib/model-picker-options";
import { modelCapabilityConfigFor, videoDurationOptions } from "@/lib/model-capabilities";
import { GIF_FRAME_COUNT_PRESETS, GIF_FRAME_DURATION_PRESETS_MS, gifFrameDurationLabel, gifLoopSeconds, imageAnimatedGifSupported } from "@/lib/image-animation";
import { imageResolutionUsesQuality } from "@/lib/image-size-presets";
import type { CreationInputSettings } from "@/services/assistant-attachments";
import { selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";
import { creationGenerationConfig, creationOptionsForModelSwitch, creationParameterSummary } from "./creation-generation-config";

export { CreationModeTabs } from "@/components/creation/creation-mode-tabs";
export function defaultCreationSettings(config: AiConfig): CreationInputSettings {
    return { mode: "text", image: { model: config.imageModel, count: Number(config.creationImageCount) || 1, options: { ...config.creationImageOptions } }, video: { model: config.videoModel, count: 1, options: { ...config.creationVideoOptions } } };
}


export function CreationMediaControls({ config, settings, onChange, onMissingConfig, tools, disabled = false }: { config: AiConfig; settings: CreationInputSettings; onChange: (value: CreationInputSettings) => void; onMissingConfig: () => void; tools?: ReactNode; disabled?: boolean }) {
    const [open, setOpen] = useState(false), [modelNotice, setModelNotice] = useState("");
    const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
    const kind = settings.mode === "video" ? "video" : "image", image = kind === "image", state = settings[kind];
    const live = creationGenerationConfig(config, kind, state.options, state.model);
    const profile = modelCapabilityConfigFor(live, state.model);
    const groups = channelModelOptions(config, selectableModelsByCapability(config, kind));
    const update = (patch: Partial<typeof state>) => onChange({ ...settings, [kind]: { ...state, ...patch } });
    const option = (patch: Record<string, string>) => update({ options: { ...state.options, ...patch } });
    const durations = profile.video ? videoDurationOptions(profile.video) : [];
    const animationSupported = image && imageAnimatedGifSupported(profile.image);
    const animated = animationSupported && live.imageOutputFormat === "gif";
    // 摘要写全关键参数，发送按钮因此只需写"生成"。
    const fullSummary = creationParameterSummary(config, kind, state.model, state.options, state.count);
    const summaryParts = fullSummary.split(" · ");
    const summary = image ? summaryParts.filter(part => !/^\d+ 张$/.test(part)).join(" · ") : fullSummary;
    const accessibleSummary = fullSummary;
    useEffect(() => { setOpen(false); setModelNotice(""); }, [kind]);
    // 与底栏其他控件同时锁定（提交中等）；锁定时收起已打开的参数面板。
    useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
    useEffect(() => { if (open) requestAnimationFrame(() => (panel.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') || panel.current?.querySelector<HTMLElement>("button, input"))?.focus({ preventScroll: true })); }, [open]);
    const chooseModel = (model: string) => {
        const options = creationOptionsForModelSwitch(config, kind, state.options, state.model, model);
        update({ model, options });
        // 只有当前参数在新模型下不可用、被换成默认值时才提示，避免每次切换都显示。
        const changed = Object.entries(options).some(([key, value]) => String((live as unknown as Record<string, unknown>)[key] ?? "") !== String(value ?? ""));
        setModelNotice(changed ? "已按所选模型更新可用参数" : "");
    };
    const qualityLabels: Record<string, string> = { low: "低", medium: "中", high: "高", standard: "标准", hd: "高清", auto: "自动" };
    const countPresets = [1, 2, 4, 6];
    // 清晰度与质量共用同一参数时（aspect_ratio 协议），质量已由清晰度决定，不再单列。
    const qualityRow = image && profile.image?.quality.supported && !imageResolutionUsesQuality(profile.image);
    // 所有参数平铺在一屏：左标题 + 右侧多选一按钮组，选中即生效。
    const content = <div ref={panel} className="creation-parameter-panel" role="dialog" aria-label={image ? "图片参数" : "视频参数"} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
        {modelNotice ? <p className="creation-chat-hint" role="status">{modelNotice}</p> : null}
        <div className="creation-parameter-body">
        {image && profile.image && !animated ? <ImageSizePicker compact profile={profile.image} size={live.size} quality={live.quality} onChange={(size, quality) => update({ options: { ...state.options, size, ...(quality ? { quality } : {}) }, sizeManuallySelected: true })} /> : null}
        {!image && profile.video ? <>
            <div className="creation-parameter-row"><span className="creation-field-title">比例</span><ChoiceGroup ariaLabel="视频比例" columns={6} className="is-ratio" value={live.size} onChange={size => option({ size })}
                options={profile.video.ratios.map(value => ({ value, label: value === "auto" ? "自动" : value, icon: <RatioShape ratio={value === "auto" ? "1:1" : value} />, ariaLabel: "视频比例 " + value }))} /></div>
            {profile.video.resolutions.length > 1 ? <div className="creation-parameter-row"><span className="creation-field-title">分辨率</span><ChoiceGroup ariaLabel="视频分辨率" value={live.vquality} onChange={vquality => option({ vquality })} options={profile.video.resolutions.map(value => ({ value, label: value }))} /></div> : null}
            <div className="creation-parameter-row"><span className="creation-field-title">时长</span>{durations.length > 1 ? <div className="creation-duration"><Slider ariaLabelForHandle="视频时长" min={0} max={durations.length - 1} step={1} value={Math.max(0, durations.indexOf(Number(live.videoSeconds)))} onChange={index => option({ videoSeconds: String(durations[index]) })} tooltip={{ formatter: index => durations[index || 0] + " 秒" }} /><output>{live.videoSeconds} 秒</output></div> : <output className="creation-parameter-value">{live.videoSeconds} 秒</output>}</div>
            {profile.video.generateAudio.supported || profile.video.watermark.supported ? <div className="creation-parameter-switches">
                {profile.video.generateAudio.supported ? <label>生成声音<Switch size="small" aria-label="视频声音" checked={live.videoGenerateAudio === "true"} onChange={value => option({ videoGenerateAudio: String(value) })} /></label> : null}
                {profile.video.watermark.supported ? <label>水印<Switch size="small" aria-label="视频水印" checked={live.videoWatermark === "true"} onChange={value => option({ videoWatermark: String(value) })} /></label> : null}
            </div> : null}
        </> : null}
        {image ? <>
            <div className="creation-parameter-row"><span className="creation-field-title">数量</span><div className="creation-count-choices">
                <ChoiceGroup ariaLabel="快捷数量" value={countPresets.includes(state.count) ? state.count : undefined} onChange={count => update({ count })} options={countPresets.map(value => ({ value, label: value }))} />
                <InputNumber className={countPresets.includes(state.count) ? undefined : "is-active"} size="small" controls={false} aria-label="图片数量" min={1} max={15} precision={0} value={state.count} onChange={value => update({ count: value || 1 })} />
            </div></div>
            {qualityRow ? <div className="creation-parameter-row"><span className="creation-field-title">质量</span><ChoiceGroup ariaLabel="图片质量" value={live.quality} onChange={quality => option({ quality })} options={profile.image!.quality.values.map(value => ({ value, label: qualityLabels[value] || value }))} /></div> : null}
            {animationSupported || profile.image?.transparentBackground.supported ? <div className="creation-parameter-switches">
                {animationSupported ? <label>动图 GIF<Switch size="small" aria-label="生成动图 GIF" checked={animated} onChange={value => option({ imageOutputFormat: value ? "gif" : "" })} /></label> : null}
                {profile.image?.transparentBackground.supported && !animated ? <label>透明背景<Switch size="small" aria-label="图片透明背景" checked={live.transparentBackground === "true"} onChange={value => option({ transparentBackground: String(value) })} /></label> : null}
            </div> : null}
            {animated ? <>
                <div className="creation-parameter-row"><span className="creation-field-title">帧数</span><ChoiceGroup ariaLabel="动图帧数" value={Number(live.gifFrameCount)} onChange={value => option({ gifFrameCount: String(value) })} options={GIF_FRAME_COUNT_PRESETS.map(value => ({ value, label: value }))} /></div>
                <div className="creation-parameter-row"><span className="creation-field-title">每帧</span><ChoiceGroup ariaLabel="每帧时长" value={Number(live.gifFrameDurationMs)} onChange={value => option({ gifFrameDurationMs: String(value) })} options={GIF_FRAME_DURATION_PRESETS_MS.map(value => ({ value, label: gifFrameDurationLabel(value) }))} /></div>
                <p className="creation-parameter-note">约 {gifLoopSeconds(live.gifFrameCount, live.gifFrameDurationMs)} 秒循环一次。帧尺寸由模型决定，不能用透明背景。</p>
            </> : null}
            {(profile.image?.fixedOutputs || 0) > 0 ? <p className="creation-parameter-note">该模型每次固定生成 {profile.image?.fixedOutputs} 张，创作页暂不支持，请在画布中使用或换一个模型。</p> : null}
        </> : null}
        </div>
    </div>;
    return <div className="creation-media-toolbar">
        {tools}
        {groups.length ? <ChannelModelSelect className="canvas-assistant-model creation-media-model" aria-label={image ? "图片模型" : "视频模型"} size="small" variant="borderless" placement="topLeft" value={state.model} placeholder="选择模型" groups={groups} popupClassName="creation-popup-surface" disabled={disabled} onChange={chooseModel} onOpenChange={value => { if (value) setOpen(false); }} /> : <Button type="text" size="small" disabled={disabled} onClick={onMissingConfig}>配置生成模型</Button>}
        <Popover trigger="click" placement="topLeft" arrow={false} open={open && !disabled} onOpenChange={next => setOpen(next && !disabled)} content={content} classNames={{ root: "creation-parameter-popover creation-popup-surface" }}>
            <button ref={trigger} type="button" className="creation-footer-chip creation-parameter-trigger" title="生成设置" aria-label={(image ? "图片参数 " : "视频参数 ") + accessibleSummary} aria-haspopup="dialog" aria-expanded={open && !disabled} disabled={disabled || !state.model}><SlidersHorizontal size={14} aria-hidden /><span className="creation-parameter-summary">{summary}</span>{image ? <span className="creation-parameter-count" aria-hidden="true">· {state.count}</span> : null}<ChevronDown size={12} aria-hidden /></button>
        </Popover>
    </div>;
}
