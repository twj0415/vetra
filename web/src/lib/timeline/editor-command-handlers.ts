import type { SrtEntry, TimelineClip, TimelineProject, TimelineTrack, TimelineTrackKind } from "@/types/timeline";
import type {
    AddClipPayload,
    AddSubtitlePayload,
    AddTrackPayload,
    CommandHandler,
    MoveClipPayload,
    RebuildSubtitleClipsPayload,
    RemoveClipPayload,
    RemoveSubtitlePayload,
    RemoveTrackPayload,
    SetClipPropertyPayload,
    SetTrackFlagPayload,
    SplitClipPayload,
    TrimClipPayload,
} from "@/lib/timeline/editor-commands";

function fail(op: string, message: string): never {
    throw new Error(`edit command "${op}" rejected: ${message}`);
}

function assertClipShape(op: string, clip: unknown): asserts clip is TimelineClip {
    if (typeof clip !== "object" || clip === null) fail(op, "clip must be an object");
    const candidate = clip as TimelineClip;
    if (typeof candidate.id !== "string" || candidate.id.length === 0) fail(op, "clip.id must be a non-empty string");
    if (!["video", "audio", "subtitle", "text", "image"].includes(candidate.kind)) fail(op, `clip.kind must be a valid clip kind, got "${candidate.kind}"`);
    if (typeof candidate.trackId !== "string" || candidate.trackId.length === 0) fail(op, "clip.trackId must be a non-empty string");
    if (typeof candidate.nodeId !== "string" || candidate.nodeId.length === 0) fail(op, "clip.nodeId must be a non-empty string");
    if (typeof candidate.startMs !== "number" || !Number.isFinite(candidate.startMs) || candidate.startMs < 0) fail(op, "clip.startMs must be a non-negative finite number");
    if (typeof candidate.durationMs !== "number" || !Number.isFinite(candidate.durationMs) || candidate.durationMs <= 0) fail(op, "clip.durationMs must be a positive finite number");
}

function findTrackOrThrow(op: string, state: TimelineProject, trackId: string) {
    const track = state.tracks.find((item) => item.id === trackId);
    if (!track) fail(op, `track "${trackId}" does not exist`);
    return track;
}

function findClipOrThrow(op: string, state: TimelineProject, id: string): TimelineClip {
    const clip = state.clips.find((item) => item.id === id);
    if (!clip) fail(op, `clip "${id}" does not exist`);
    return clip;
}

function recomputeDurationMs(clips: TimelineClip[]): number {
    return clips.reduce((max, clip) => Math.max(max, clip.startMs + clip.durationMs), 0);
}

function withClips(state: TimelineProject, clips: TimelineClip[]): TimelineProject {
    return { ...state, clips, durationMs: recomputeDurationMs(clips) };
}

function handleAddClip(state: TimelineProject, payload: unknown): TimelineProject {
    const { clip } = payload as AddClipPayload;
    assertClipShape("addClip", clip);
    if (clip.kind === "subtitle") fail("addClip", 'subtitle clips must use op "addSubtitle"');
    findTrackOrThrow("addClip", state, clip.trackId);
    return withClips(state, [...state.clips, clip]);
}

function handleMoveClip(state: TimelineProject, payload: unknown): TimelineProject {
    const { id, startMs, trackId } = payload as MoveClipPayload;
    if (typeof startMs !== "number" || !Number.isFinite(startMs) || startMs < 0) fail("moveClip", "startMs must be a non-negative finite number");
    const clip = findClipOrThrow("moveClip", state, id);
    if (trackId !== undefined) findTrackOrThrow("moveClip", state, trackId);
    const moved = { ...clip, startMs, ...(trackId !== undefined ? { trackId } : {}) };
    return withClips(state, state.clips.map((item) => (item.id === id ? moved : item)));
}

function handleTrimClip(state: TimelineProject, payload: unknown): TimelineProject {
    const { id, startMs, durationMs, sourceStartMs } = payload as TrimClipPayload;
    const clip = findClipOrThrow("trimClip", state, id);
    const nextStartMs = startMs ?? clip.startMs;
    const nextDurationMs = durationMs ?? clip.durationMs;
    const nextSourceStartMs = sourceStartMs ?? clip.sourceStartMs ?? 0;
    if (!Number.isFinite(nextStartMs) || nextStartMs < 0) fail("trimClip", "startMs must be a non-negative finite number");
    if (!Number.isFinite(nextDurationMs) || nextDurationMs <= 0) fail("trimClip", "durationMs must be a positive finite number");
    if (!Number.isFinite(nextSourceStartMs) || nextSourceStartMs < 0) fail("trimClip", "sourceStartMs must be a non-negative finite number");

    const sourceDuration = clip.sourceDurationMs ?? 0;
    if (sourceDuration > 0) {
        if (nextDurationMs > sourceDuration) fail("trimClip", `durationMs ${nextDurationMs} exceeds sourceDurationMs ${sourceDuration}`);
        if (nextSourceStartMs + nextDurationMs > sourceDuration) fail("trimClip", "sourceStartMs + durationMs exceeds sourceDurationMs");
    }

    const trimmed: TimelineClip = {
        ...clip,
        startMs: nextStartMs,
        durationMs: nextDurationMs,
        sourceStartMs: nextSourceStartMs,
    };
    return withClips(state, state.clips.map((item) => (item.id === id ? trimmed : item)));
}

function handleSplitClip(state: TimelineProject, payload: unknown): TimelineProject {
    const { id, splitAtMs } = payload as SplitClipPayload;
    if (typeof splitAtMs !== "number" || !Number.isFinite(splitAtMs)) fail("splitClip", "splitAtMs must be a finite number");
    const clip = findClipOrThrow("splitClip", state, id);
    const clipEnd = clip.startMs + clip.durationMs;
    if (splitAtMs <= clip.startMs || splitAtMs >= clipEnd) {
        fail("splitClip", `splitAtMs ${splitAtMs} must be strictly inside clip [${clip.startMs}, ${clipEnd})`);
    }

    const leftDuration = splitAtMs - clip.startMs;
    const rightDuration = clipEnd - splitAtMs;
    const left: TimelineClip = { ...clip, durationMs: leftDuration };
    const right: TimelineClip = {
        ...clip,
        id: `${clip.id}:split:${splitAtMs}`,
        startMs: splitAtMs,
        durationMs: rightDuration,
        sourceStartMs: (clip.sourceStartMs ?? 0) + leftDuration,
    };
    const index = state.clips.findIndex((item) => item.id === id);
    const clips = [...state.clips.slice(0, index), left, right, ...state.clips.slice(index + 1)];
    return withClips(state, clips);
}

function handleRemoveClip(state: TimelineProject, payload: unknown): TimelineProject {
    const { id } = payload as RemoveClipPayload;
    if (typeof id !== "string" || id.length === 0) fail("removeClip", "id must be a non-empty string");
    findClipOrThrow("removeClip", state, id);
    return withClips(state, state.clips.filter((item) => item.id !== id));
}

const CLIP_PROPERTY_WHITELIST = new Set(["title", "text", "volume", "fadeInMs", "fadeOutMs", "subtitleEntryIndex"]);

function handleSetClipProperty(state: TimelineProject, payload: unknown): TimelineProject {
    const { id, patch } = payload as SetClipPropertyPayload;
    if (typeof patch !== "object" || patch === null || Array.isArray(patch)) fail("setClipProperty", "patch must be an object");
    const keys = Object.keys(patch);
    if (keys.length === 0) fail("setClipProperty", "patch must not be empty");
    for (const key of keys) {
        if (!CLIP_PROPERTY_WHITELIST.has(key)) fail("setClipProperty", `property "${key}" is not editable via setClipProperty (use the dedicated op)`);
    }
    const clip = findClipOrThrow("setClipProperty", state, id);
    const updated = { ...clip, ...patch };
    return withClips(state, state.clips.map((item) => (item.id === id ? updated : item)));
}

function handleAddSubtitle(state: TimelineProject, payload: unknown): TimelineProject {
    const { clip } = payload as AddSubtitlePayload;
    assertClipShape("addSubtitle", clip);
    if (clip.kind !== "subtitle") fail("addSubtitle", `clip.kind must be "subtitle", got "${clip.kind}"`);
    findTrackOrThrow("addSubtitle", state, clip.trackId);
    return withClips(state, [...state.clips, clip]);
}

function handleRemoveSubtitle(state: TimelineProject, payload: unknown): TimelineProject {
    const { id } = payload as RemoveSubtitlePayload;
    if (typeof id !== "string" || id.length === 0) fail("removeSubtitle", "id must be a non-empty string");
    const clip = findClipOrThrow("removeSubtitle", state, id);
    if (clip.kind !== "subtitle") fail("removeSubtitle", `clip "${id}" is not a subtitle clip`);
    return withClips(state, state.clips.filter((item) => item.id !== id));
}

export const TRACK_KIND_BASE_LABELS: Record<TimelineTrackKind, string> = {
    video: "视频",
    image: "图片",
    text: "文本",
    audio: "音频",
    subtitle: "字幕",
};

function handleAddTrack(state: TimelineProject, payload: unknown): TimelineProject {
    const { kind } = payload as AddTrackPayload;
    if (!(kind in TRACK_KIND_BASE_LABELS)) {
        fail("addTrack", `track kind must be one of "video" | "image" | "text" | "audio" | "subtitle", got "${String(kind)}"`);
    }
    let index = state.tracks.filter((track) => track.kind === kind).length + 1;
    let id = `${kind}-${index}`;
    while (state.tracks.some((track) => track.id === id)) {
        index += 1;
        id = `${kind}-${index}`;
    }
    const order = state.tracks.reduce((max, track) => Math.max(max, track.order), -1) + 1;
    const track: TimelineTrack = { id, kind, label: `${TRACK_KIND_BASE_LABELS[kind]} ${index}`, order };
    return { ...state, tracks: [...state.tracks, track] };
}

function handleRemoveTrack(state: TimelineProject, payload: unknown): TimelineProject {
    const { trackId } = payload as RemoveTrackPayload;
    if (typeof trackId !== "string" || trackId.length === 0) fail("removeTrack", "trackId must be a non-empty string");
    const track = findTrackOrThrow("removeTrack", state, trackId);
    const lastOfKind = state.tracks.filter((item) => item.kind === track.kind).length <= 1;
    if (lastOfKind) fail("removeTrack", `cannot remove the last "${track.kind}" track`);
    return {
        ...state,
        tracks: state.tracks.filter((item) => item.id !== trackId),
        clips: state.clips.filter((clip) => clip.trackId !== trackId),
    };
}

function handleSetTrackFlag(state: TimelineProject, payload: unknown): TimelineProject {
    const { trackId, flag, value } = payload as SetTrackFlagPayload;
    if (typeof trackId !== "string" || trackId.length === 0) fail("setTrackFlag", "trackId must be a non-empty string");
    if (flag !== "visible" && flag !== "muted") fail("setTrackFlag", "flag must be \"visible\" or \"muted\"");
    if (typeof value !== "boolean") fail("setTrackFlag", "value must be a boolean");
    findTrackOrThrow("setTrackFlag", state, trackId);
    return {
        ...state,
        tracks: state.tracks.map((track) => (track.id === trackId ? { ...track, [flag]: value } : track)),
    };
}

function assertSubtitleEntries(op: string, entries: unknown): asserts entries is SrtEntry[] {
    if (!Array.isArray(entries)) fail(op, "entries must be an array of SrtEntry");
    const seen = new Set<number>();
    for (const entry of entries) {
        if (typeof entry !== "object" || entry === null) fail(op, "entries must contain SrtEntry objects");
        const candidate = entry as SrtEntry;
        if (!Number.isInteger(candidate.index) || candidate.index < 0) fail(op, `entry index must be a non-negative integer, got ${candidate.index}`);
        if (seen.has(candidate.index)) fail(op, `duplicate entry index ${candidate.index}`);
        seen.add(candidate.index);
        if (!Number.isFinite(candidate.startMs) || candidate.startMs < 0) fail(op, `entry ${candidate.index} startMs must be a non-negative finite number`);
        if (!Number.isFinite(candidate.endMs) || candidate.endMs <= candidate.startMs) fail(op, `entry ${candidate.index} endMs must be greater than startMs`);
        if (typeof candidate.text !== "string") fail(op, `entry ${candidate.index} text must be a string`);
    }
}

function handleRebuildSubtitleClips(state: TimelineProject, payload: unknown): TimelineProject {
    const { nodeId, entries, trackId } = payload as RebuildSubtitleClipsPayload;
    if (typeof nodeId !== "string" || nodeId.length === 0) fail("rebuildSubtitleClips", "nodeId must be a non-empty string");
    assertSubtitleEntries("rebuildSubtitleClips", entries);

    const explicitTrack = trackId !== undefined ? findTrackOrThrow("rebuildSubtitleClips", state, trackId) : null;
    if (explicitTrack && explicitTrack.kind !== "subtitle") fail("rebuildSubtitleClips", `track "${trackId}" is not a subtitle track`);
    const subtitleTrack = explicitTrack ?? state.tracks.find((track) => track.kind === "subtitle");
    if (!subtitleTrack) fail("rebuildSubtitleClips", "no subtitle track available");

    const rebuilt: TimelineClip[] = entries.map((entry) => ({
        id: `${nodeId}:subtitle:${entry.index}`,
        kind: "subtitle" as const,
        nodeId,
        trackId: subtitleTrack.id,
        startMs: entry.startMs,
        durationMs: entry.endMs - entry.startMs,
        subtitleEntryIndex: entry.index,
        text: entry.text,
    }));
    const clips = [...state.clips.filter((clip) => !(clip.kind === "subtitle" && clip.nodeId === nodeId)), ...rebuilt];
    return withClips(state, clips);
}

export const BUILTIN_HANDLERS: ReadonlyArray<readonly [string, CommandHandler]> = [
    ["addClip", handleAddClip],
    ["moveClip", handleMoveClip],
    ["trimClip", handleTrimClip],
    ["splitClip", handleSplitClip],
    ["removeClip", handleRemoveClip],
    ["setClipProperty", handleSetClipProperty],
    ["addSubtitle", handleAddSubtitle],
    ["removeSubtitle", handleRemoveSubtitle],
    ["addTrack", handleAddTrack],
    ["removeTrack", handleRemoveTrack],
    ["setTrackFlag", handleSetTrackFlag],
    ["rebuildSubtitleClips", handleRebuildSubtitleClips],
];
