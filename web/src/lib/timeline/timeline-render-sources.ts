import type { CanonicalTimelinePlan } from "./timeline-canonical-plan";

const TRIM_TOLERANCE_MS = 100;

export type TimelineSourceFacts = {
    hasAudio: boolean;
    hasVideo: boolean;
    durationMs: number;
};

export function resolveTimelineRenderSources<T extends { nodeId: string }>(
    plan: CanonicalTimelinePlan,
    sources: readonly T[],
): T[] {
    const byId = new Map(sources.map((source) => [source.nodeId, source]));
    const ids = new Set<string>();
    for (const segment of plan.segments) {
        if (segment.kind !== "gap" && segment.sourceId) ids.add(segment.sourceId);
    }
    for (const clip of plan.audio ?? []) {
        if (clip.sourceId) ids.add(clip.sourceId);
    }
    return Array.from(ids, (id) => {
        const source = byId.get(id);
        if (!source) throw new Error("找不到素材：" + id);
        return source;
    });
}

function validateTrim(clipId: string, sourceEndMs: number, durationMs: number) {
    if (durationMs <= 0) throw new Error("无法解析素材：" + clipId);
    if (sourceEndMs > durationMs + TRIM_TOLERANCE_MS) {
        throw new Error("素材时长不足，请调整裁剪范围：" + clipId);
    }
}

export function applyTimelineSourceFacts(plan: CanonicalTimelinePlan, facts: ReadonlyMap<string, TimelineSourceFacts>) {
    for (const segment of plan.segments ?? []) {
        if (segment.kind === "gap") {
            segment.hasAudio = false;
            continue;
        }
        const fact = facts.get(segment.sourceId ?? "");
        if (!fact) throw new Error("找不到素材：" + (segment.clipId || segment.sourceId || ""));
        if (segment.kind === "image") {
            segment.hasAudio = false;
        } else if (segment.kind === "video") {
            const clipId = segment.clipId ?? "";
            if (!fact.hasVideo) throw new Error("素材缺少所需音视频轨：" + clipId);
            validateTrim(clipId, (segment.sourceStartMs || 0) + segment.durationMs, fact.durationMs);
            segment.hasAudio = fact.hasAudio && !segment.muted;
        }
    }
    for (const clip of plan.audio ?? []) {
        const fact = facts.get(clip.sourceId);
        if (!fact) throw new Error("找不到素材：" + clip.clipId);
        if (!fact.hasAudio) throw new Error("独立音频素材没有可用音轨");
        validateTrim(clip.clipId, clip.sourceStartMs + clip.durationMs, fact.durationMs);
    }
}
