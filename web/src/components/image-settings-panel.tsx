import { ImageSizePicker } from "./image-size-picker";
import { imageResolutionUsesQuality } from "@/lib/image-size-presets";
import { type CSSProperties, type ReactNode } from "react";
import "./image-settings-panel.css";
import { ConfigProvider } from "antd";
import { Switch } from "@/components/ui/base/switch";

import { type CanvasTheme } from "@/lib/canvas-theme";
import { buildImageResolutionOptions, formatImageResolutionSize } from "@/lib/image-resolution-tiers";
import { normalizeImageValue, type ImageCapabilityConfig } from "@/lib/model-capabilities";
import { GIF_FRAME_COUNT_PRESETS, GIF_FRAME_DURATION_PRESETS_MS, gifFrameDurationLabel, gifLoopSeconds, imageAnimatedGifSupported, normalizeImageAnimation } from "@/lib/image-animation";
import { mergedImageCapabilityConfig } from "@/lib/model-selection";
import { resolveModelRequestConfig, type AiConfig } from "@/stores/use-config-store";
import { seedreamProtocolFamily } from "@/lib/seedream-image";
import { SeedreamSettings } from "./seedream-settings";

const qualityOptions = [
    { value: "auto", label: "自动" },
    { value: "high", label: "高" },
    { value: "xhigh", label: "超高" },
    { value: "max", label: "最高" },
    { value: "medium", label: "中" },
    { value: "low", label: "低" },
    { value: "1k", label: "1K" },
    { value: "2k", label: "2K" },
    { value: "4k", label: "4K" },
];

type AspectOption = { value: string; label: string; width: number; height: number; icon: string; size?: string };

const aspectOptions: AspectOption[] = [
    { value: "1:1", label: "1:1", width: 1024, height: 1024, icon: "square" },
    { value: "3:2", label: "3:2", width: 1536, height: 1024, icon: "landscape" },
    { value: "2:3", label: "2:3", width: 1024, height: 1536, icon: "portrait" },
    { value: "4:3", label: "4:3", width: 1360, height: 1024, icon: "landscape" },
    { value: "3:4", label: "3:4", width: 1024, height: 1360, icon: "portrait" },
    { value: "16:9", label: "16:9", width: 1824, height: 1024, icon: "landscape" },
    { value: "2:1", label: "2:1", size: "2048x1024", width: 2048, height: 1024, icon: "landscape" },
    { value: "1:2", label: "1:2", size: "1024x2048", width: 1024, height: 2048, icon: "portrait" },
    { value: "21:9", label: "21:9", size: "2352x1008", width: 2352, height: 1008, icon: "landscape" },
    { value: "9:16", label: "9:16", width: 1024, height: 1824, icon: "portrait" },
    { value: "1:1-2k", label: "1:1(2k)", size: "2048x2048", width: 2048, height: 2048, icon: "square" },
    { value: "16:9-2k", label: "16:9(2k)", size: "2048x1152", width: 2048, height: 1152, icon: "landscape" },
    { value: "9:16-2k", label: "9:16(2k)", size: "1152x2048", width: 1152, height: 2048, icon: "portrait" },
    { value: "16:9-4k", label: "16:9(4k)", size: "3840x2160", width: 3840, height: 2160, icon: "landscape" },
    { value: "9:16-4k", label: "9:16(4k)", size: "2160x3840", width: 2160, height: 3840, icon: "portrait" },
    { value: "auto", label: "auto", width: 0, height: 0, icon: "auto" },
];

type ImageSettingsPanelProps = {
    config: AiConfig;
    onConfigChange: (key: "quality" | "size" | "transparentBackground" | "count" | "seedreamMode" | "seedreamMaxImages" | "seedreamOutputFormat" | "seedreamOptimize" | "seedreamWatermark" | "imageOutputFormat" | "gifFrameCount" | "gifFrameDurationMs", value: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    showQuality?: boolean;
    showTransparent?: boolean;
    showSize?: boolean;
    showCount?: boolean;
    /** 只有节点自身的生成设置显示动图；蒙版、区域编辑等工具始终输出静态图。 */
    showAnimation?: boolean;
    className?: string;
    maxCount?: number;
    quickCount?: number;
};

export function ImageSettingsPanel({ config, onConfigChange, theme, showTitle = true, showQuality = true, showTransparent = true, showSize = true, showCount = true, showAnimation = false, className = "w-[300px]", maxCount = 15, quickCount = 3 }: ImageSettingsPanelProps) {
    const profile = mergedImageCapabilityConfig(config, config.model || config.imageModel);
    const seedream = seedreamProtocolFamily(config.model || config.imageModel, resolveModelRequestConfig(config, config.model || config.imageModel).interfaceType);
    const normalized = normalizeImageValue(profile, config);
    const quality = normalized.quality;
    const transparentBackground = normalized.transparentBackground === "true";
    const animationSupported = showAnimation && imageAnimatedGifSupported(profile);
    const animation = normalizeImageAnimation(profile, config);
    const animated = animationSupported && animation.imageOutputFormat === "gif";
    // 多张图拆成多次单张请求，可选张数不受模型 maxOutputs 限制。
    const effectiveMaxCount = maxCount;
    const count = Math.max(1, Math.min(effectiveMaxCount, Number(normalized.count)));
    const activeSize = normalized.size;
    const activeQualityOptions = profile.quality.values.map((value) => qualityOptions.find((item) => item.value === value) || { value, label: value });

    const transparentVisible = showTransparent && !animated && profile.transparentBackground.supported && (!seedream || config.seedreamMode !== "layers");
    const transparentHint = seedream ? "保留参考图中的透明区域，需要连接一张透明图片。" : "请求模型输出保留 Alpha 通道的 PNG";
    // 颜色按画布主题写入变量，样式表只引用变量：轨道 7%、悬停 10%、选中 12% 加一圈淡描边，不用亮白边。
    const themeVars = {
        color: theme.node.text,
        "--is-muted": theme.node.muted,
        "--is-track": theme.toolbar.itemHover,
        "--is-hover": theme.toolbar.activeBg,
        "--is-active": theme.toolbar.activeBg,
        "--is-ring": theme.toolbar.border,
    } as CSSProperties;

    // 顺序：尺寸（分辨率 / 比例 / 自定义）→ 质量 → 张数 → 开关；与常用程度一致，开关说明收进悬停提示。
    return (
        <ImageSettingsTheme theme={theme}>
            <div
                className={`image-settings-panel ${className}`}
                style={themeVars}
                onMouseDown={(event) => {
                    event.stopPropagation();
                    if (event.target instanceof HTMLInputElement) return;
                    if (document.activeElement instanceof HTMLInputElement && event.currentTarget.contains(document.activeElement)) document.activeElement.blur();
                }}
            >
                {showTitle ? <div className="image-settings-title">图像设置</div> : null}
                {seedream ? <SeedreamSettings config={config} family={seedream} profile={profile} onChange={onConfigChange} theme={theme} /> : showSize && !animated ? <ImageSizePicker profile={profile} size={activeSize} quality={quality} onChange={(size, nextQuality) => applyImageSizeSelection(onConfigChange, size, nextQuality)} /> : null}
                {showQuality && profile.quality.supported && !imageResolutionUsesQuality(profile) ? <div className="image-settings-group">
                    <SettingTitle>{isGrokResolutionQuality(profile) ? "分辨率" : "质量"}</SettingTitle>
                    <div className="image-settings-segmented" role="group" aria-label={isGrokResolutionQuality(profile) ? "分辨率" : "质量"}>
                        {activeQualityOptions.map((item) => (
                            <OptionPill key={item.value} selected={quality === item.value} onClick={() => onConfigChange("quality", item.value)}>
                                {item.label}
                            </OptionPill>
                        ))}
                    </div>
                </div> : null}
                {showCount && profile.fixedOutputs ? (
                    <div className="image-settings-hint">每次固定生成 {profile.fixedOutputs} 张</div>
                ) : showCount && effectiveMaxCount > 1 ? (
                    <div className="image-settings-group">
                        <SettingTitle>{seedream ? "生成批次" : "生成张数"}</SettingTitle>
                        <div className="image-settings-segmented" role="group" aria-label={seedream ? "生成批次" : "生成张数"}>
                            {Array.from({ length: Math.min(quickCount, effectiveMaxCount) }, (_, index) => index + 1).map((value) => (
                                <OptionPill key={value} selected={count === value} onClick={() => onConfigChange("count", String(value))}>
                                    {value}
                                </OptionPill>
                            ))}
                            <CountInput value={count} quickCount={quickCount} max={effectiveMaxCount} onChange={(value) => onConfigChange("count", String(value || 1))} />
                        </div>
                    </div>
                ) : null}
                {transparentVisible ? (
                    <div className="image-settings-switch-row" title={transparentHint}>
                        <SettingTitle>透明背景</SettingTitle>
                        <span onMouseDown={(event) => event.stopPropagation()}>
                            <Switch
                                size="sm"
                                aria-label="透明背景"
                                aria-description={transparentHint}
                                checked={transparentBackground}
                                onChange={(checked) => { onConfigChange("transparentBackground", checked ? "true" : "false"); if (checked && seedream) onConfigChange("seedreamOutputFormat", "png"); }}
                            />
                        </span>
                    </div>
                ) : null}
                {animationSupported ? <div className="image-settings-group">
                    <div className="image-settings-switch-row" title="生成循环播放的 GIF；帧尺寸由模型决定，不能用透明背景。">
                        <SettingTitle>动图 GIF</SettingTitle>
                        <span onMouseDown={(event) => event.stopPropagation()}>
                            <Switch size="sm" aria-label="生成动图 GIF" checked={animated} onChange={(checked) => onConfigChange("imageOutputFormat", checked ? "gif" : "")} />
                        </span>
                    </div>
                    {animated ? <>
                        <SettingTitle>帧数</SettingTitle>
                        <div className="image-settings-segmented" role="group" aria-label="帧数">
                            {GIF_FRAME_COUNT_PRESETS.map((value) => (
                                <OptionPill key={value} selected={Number(animation.gifFrameCount) === value} onClick={() => onConfigChange("gifFrameCount", String(value))}>
                                    {value}
                                </OptionPill>
                            ))}
                        </div>
                        <SettingTitle>每帧时长</SettingTitle>
                        <div className="image-settings-segmented" role="group" aria-label="每帧时长">
                            {GIF_FRAME_DURATION_PRESETS_MS.map((value) => (
                                <OptionPill key={value} selected={Number(animation.gifFrameDurationMs) === value} onClick={() => onConfigChange("gifFrameDurationMs", String(value))}>
                                    {gifFrameDurationLabel(value)}
                                </OptionPill>
                            ))}
                        </div>
                        <div className="image-settings-hint">约 {gifLoopSeconds(animation.gifFrameCount, animation.gifFrameDurationMs)} 秒循环一次；帧尺寸由模型决定，不能用透明背景。</div>
                    </> : null}
                </div> : null}
            </div>
        </ImageSettingsTheme>
    );
}

export function applyImageSizeSelection(onConfigChange: ImageSettingsPanelProps["onConfigChange"], size: string, quality?: string) {
    onConfigChange("size", size);
    if (quality) onConfigChange("quality", quality);
}

export function ImageSettingsTheme({ theme, children }: { theme: CanvasTheme; children: ReactNode }) {
    return (
        <ConfigProvider
            theme={{
                token: { colorBgContainer: theme.canvas.background, colorBgElevated: theme.canvas.background, colorBorder: theme.node.stroke, colorPrimary: theme.node.activeStroke, colorText: theme.node.text, colorTextLightSolid: theme.node.panel },
                components: { Button: { defaultBg: theme.canvas.background, defaultBorderColor: theme.node.stroke, defaultColor: theme.node.text } },
            }}
        >
            {children}
        </ConfigProvider>
    );
}

export function imageQualityLabel(value: string) {
    return ({ auto: "自动", high: "高", xhigh: "超高", max: "最高", medium: "中", low: "低", "1k": "1K", "2k": "2K", "4k": "4K" } as Record<string, string>)[value.toLowerCase()] || value || "默认";
}

function isGrokResolutionQuality(profile: ImageCapabilityConfig) {
    const values = profile.quality.values.map((item) => item.toLowerCase());
    return values.some((value) => ["1k", "2k", "4k"].includes(value));
}

export function imageSizeLabel(size: string) {
    const resolutionLabel = formatImageResolutionSize(size, buildImageResolutionOptions([size]));
    return resolutionLabel !== size ? resolutionLabel : aspectOptions.find((item) => (item.size || item.value) === size || item.value === size)?.label || size;
}

function OptionPill({ selected, disabled = false, onClick, children }: { selected: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
    return (
        <button
            aria-pressed={selected}
            type="button"
            className="image-settings-option"
            disabled={disabled}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={onClick}
        >
            {children}
        </button>
    );
}

function CountInput({ value, quickCount, max, onChange }: { value: number; quickCount: number; max: number; onChange: (value: number | null) => void }) {
    const commit = (input: HTMLInputElement) => {
        const next = Math.max(1, Math.min(max, Math.floor(Number(input.value) || 1)));
        input.value = String(next);
        onChange(next);
    };
    return (
        <input
            key={value > quickCount ? `custom-${value}` : "quick"}
            type="number"
            min={1}
            max={max}
            aria-label="自定义生成张数"
            placeholder="自定义"
            className={`image-settings-count-input${value > quickCount ? " is-active" : ""}`}
            defaultValue={value > quickCount ? value : ""}
            onBlur={(event) => commit(event.currentTarget)}
            onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
            }}
            onMouseDown={(event) => event.stopPropagation()}
        />
    );
}

function SettingTitle({ children }: { children: string }) {
    return <div className="image-settings-label">{children}</div>;
}
