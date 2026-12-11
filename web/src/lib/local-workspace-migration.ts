import { withoutRetiredDirectorNodes } from "@/lib/canvas/retired-canvas-nodes";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";

type LocalCanvasProject = {
    remoteContentHash?: string;
    directorScenes?: unknown;
    nodes?: CanvasNodeData[];
    connections?: CanvasConnection[];
    [key: string]: unknown;
};
type LocalAsset = {
    metadata?: Record<string, unknown>;
    pendingRemoteUpload?: boolean;
    remoteUploadError?: string;
    [key: string]: unknown;
};

export function normalizeLocalCanvasProject<T extends LocalCanvasProject>(project: T): T {
    const graph = Array.isArray(project.nodes) && Array.isArray(project.connections)
        ? withoutRetiredDirectorNodes(project.nodes, project.connections)
        : undefined;
    if (!project.remoteContentHash && !("directorScenes" in project) && (!graph || graph.nodes === project.nodes)) return project;
    const next = { ...project, ...graph };
    delete next.remoteContentHash;
    delete next.directorScenes;
    return next;
}

/** External plugin sync records are not part of a local workspace asset. */
export function normalizeLocalAsset<T extends LocalAsset>(asset: T): T {
    const hasLegacyRemoteState = Boolean(asset.pendingRemoteUpload || asset.remoteUploadError || asset.metadata?.externalSync);
    if (!hasLegacyRemoteState) return asset;
    const next = { ...asset } as T;
    delete next.pendingRemoteUpload;
    delete next.remoteUploadError;
    if (asset.metadata?.externalSync) {
        const metadata = { ...asset.metadata };
        delete metadata.externalSync;
        next.metadata = metadata;
    }
    return next;
}
