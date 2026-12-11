import type { TimelineClip, TimelineProject, TimelineTrack } from "@/types/timeline";

type PreviewTrackItem = {
    clip: TimelineClip;
    track: TimelineTrack | undefined;
};

export function createPreviewTrackIndex(project: TimelineProject | null | undefined) {
    const videos: PreviewTrackItem[] = [];
    const images: PreviewTrackItem[] = [];
    if (!project) return { videos, images };

    const tracksById = new Map<string, TimelineTrack>();
    const hiddenTracks = new Set<string>();
    for (const track of project.tracks) {
        if (!tracksById.has(track.id)) tracksById.set(track.id, track);
        if (track.visible === false) hiddenTracks.add(track.id);
    }
    for (const clip of project.clips) {
        if (hiddenTracks.has(clip.trackId)) continue;
        const track = tracksById.get(clip.trackId);
        if (clip.kind === "video") videos.push({ clip, track });
        if (clip.kind === "image") images.push({ clip, track });
    }
    return { videos, images };
}

export function readPreviewFrame(index: ReturnType<typeof createPreviewTrackIndex>, timeMs: number) {
    const intersects = ({ clip }: PreviewTrackItem) => clip.startMs <= timeMs && timeMs < clip.startMs + clip.durationMs;
    return index.videos.find(intersects) ?? index.images.find(intersects);
}
