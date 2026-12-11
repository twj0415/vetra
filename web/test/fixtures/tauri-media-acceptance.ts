import { captureVideoFrames } from "@/lib/canvas/canvas-video-frame";
import { mergeVideos } from "@/lib/canvas/canvas-video-merge";
import { cropVideo, trimVideoSegment } from "@/lib/canvas/canvas-video-segment";
import { exportTimelineToMp4 } from "@/lib/timeline/timeline-export";
import { fetchBackendOrExternal } from "@/services/api/backend-fetch";
import type { TimelineProject } from "@/types/timeline";

async function decodeVideo(blob: Blob) {
    if (!blob.size) throw new Error("empty video");
    const video = document.createElement("video");
    const url = URL.createObjectURL(blob);
    video.preload = "auto";
    try {
        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("video decode timed out")), 15_000);
            video.onloadeddata = () => { clearTimeout(timer); resolve(); };
            video.onerror = () => { clearTimeout(timer); reject(new Error(`video decode failed: ${video.error?.code}`)); };
            video.src = url;
        });
        if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration) || video.duration <= 0) {
            throw new Error("invalid decoded video metadata");
        }
        return { width: video.videoWidth, height: video.videoHeight, durationMs: Math.round(video.duration * 1000), bytes: blob.size };
    } finally {
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(url);
    }
}

async function stage<T>(name: string, operation: () => Promise<T>) {
    try {
        return await operation();
    } catch (error) {
        throw new Error(`${name}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
}

async function verifyMediaEdit(url: string) {
    const input = await stage("read workspace resource", async () => {
        const response = await fetchBackendOrExternal(url);
        if (!response.ok) throw new Error(`resource HTTP ${response.status}`);
        return decodeVideo(await response.blob());
    });
    const frames = await stage("capture video frames", async () => {
        const { frames, failures } = await captureVideoFrames(url, [500, 1000]);
        if (failures.length) throw new Error(JSON.stringify(failures));
        return Promise.all(frames.map(async ({ blob, timeMs }) => {
            const image = await createImageBitmap(blob);
            try {
                return { timeMs, width: image.width, height: image.height, type: blob.type, bytes: blob.size };
            } finally {
                image.close();
            }
        }));
    });
    const segment = await stage("trim video", async () => decodeVideo(await trimVideoSegment({ url }, { startMs: 250, endMs: 1250 }, input.durationMs)));
    const crop = { x: 0, y: 0, width: Math.floor(input.width / 4) * 2, height: Math.floor(input.height / 4) * 2 };
    const cropped = await stage("crop video", async () => decodeVideo(await cropVideo({ url }, crop)));
    const merged = await stage("merge videos", async () => decodeVideo(await mergeVideos([{ id: "a", url }, { id: "b", url }])));

    const timeline: TimelineProject = {
        version: 2,
        tracks: [{ id: "video", kind: "video", label: "Video", order: 0 }],
        clips: [{ id: "clip", kind: "video", nodeId: "source", trackId: "video", startMs: 0, durationMs: 1000 }],
        durationMs: 1000,
    };
    const exported = await stage("export timeline", async () => decodeVideo(await exportTimelineToMp4(timeline, [
        { nodeId: "source", fileName: "input.mp4", durationMs: input.durationMs, url },
    ], { context: { width: 320, height: 180, fps: 25, burnSubtitles: false } })));

    return { input, frames, segment, cropped, merged, exported };
}

Object.assign(window, { vetraVerifyMediaEdit: verifyMediaEdit });
