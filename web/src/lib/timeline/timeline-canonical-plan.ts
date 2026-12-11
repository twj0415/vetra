/** Wire contract for the render plan returned by the local editing API. */

export const CANONICAL_PLAN_VERSION = 1;

export type CanonicalPlanOutput = {
    width: number;
    height: number;
    fps: number;
    sampleRate: number;
    burnSubtitles: boolean;
};

export type CanonicalSegment = {
    kind: "video" | "image" | "gap";
    clipId?: string;
    sourceId?: string;
    startMs: number;
    durationMs: number;
    sourceStartMs?: number;
    volume: number;
    fadeInMs?: number;
    fadeOutMs?: number;
    muted?: boolean;
    hasAudio: boolean;
};

export type CanonicalAudioClip = {
    clipId: string;
    sourceId: string;
    startMs: number;
    durationMs: number;
    sourceStartMs: number;
    volume: number;
    fadeInMs?: number;
    fadeOutMs?: number;
    muted?: boolean;
};

export type CanonicalSubtitle = {
    clipId: string;
    startMs: number;
    durationMs: number;
    text: string;
};

export type CanonicalTimelinePlan = {
    version: number;
    output: CanonicalPlanOutput;
    durationMs: number;
    segments: CanonicalSegment[];
    audio: CanonicalAudioClip[];
    subtitles: CanonicalSubtitle[];
    subtitleSrt?: string;
};

export type CanonicalSourceMeta = {
    id: string;
    kind?: string;
    hasAudio?: boolean | null;
    hasVideo?: boolean | null;
    durationMs?: number;
};

export type CanonicalPlanOptions = {
    width?: number;
    height?: number;
    fps?: number;
    sampleRate?: number;
    burnSubtitles?: boolean;
};

export function assertCanonicalPlan(plan: CanonicalTimelinePlan): void {
    if (!plan || plan.version !== CANONICAL_PLAN_VERSION) {
        throw new Error("不支持的渲染计划版本");
    }
    const hasVisual = plan.segments?.some((segment) => segment.kind !== "gap");
    if (!hasVisual && !(plan.audio?.length)) {
        throw new Error("时间线没有可渲染的媒体片段");
    }
}
