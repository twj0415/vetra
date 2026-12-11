import { BUILTIN_HANDLERS } from "@/lib/timeline/editor-command-handlers";
import type { SrtEntry, TimelineClip, TimelineProject, TimelineTrackKind } from "@/types/timeline";

export type EditCommand = { op: string; payload: unknown };
export type CommandHandler = (state: TimelineProject, payload: unknown) => TimelineProject;

export type EditorCommandRegistry = {
    /** 注册命令 handler（宿主与插件共用；同名 op 覆盖，插件的注册顺序即优先级）。 */
    register: (op: string, handler: CommandHandler) => void;
    /** 应用命令：未知 op 抛错（fail-closed）；返回新状态（不可变更新）。 */
    apply: (state: TimelineProject, cmd: EditCommand) => TimelineProject;
    knownOps: () => string[];
};

export type AddClipPayload = { clip: TimelineClip };
export type MoveClipPayload = { id: string; startMs: number; trackId?: string };
export type TrimClipPayload = { id: string; startMs?: number; durationMs?: number; sourceStartMs?: number };
export type SplitClipPayload = { id: string; splitAtMs: number };
export type RemoveClipPayload = { id: string };
export type SetClipPropertyPayload = {
    id: string;
    patch: Partial<Pick<TimelineClip, "title" | "text" | "volume" | "fadeInMs" | "fadeOutMs" | "subtitleEntryIndex">>;
};
export type AddSubtitlePayload = { clip: TimelineClip };
export type RemoveSubtitlePayload = { id: string };
export type AddTrackPayload = { kind: TimelineTrackKind };
export type RemoveTrackPayload = { trackId: string };
export type SetTrackFlagPayload = { trackId: string; flag: "visible" | "muted"; value: boolean };
export type RebuildSubtitleClipsPayload = {
    nodeId: string;
    entries: SrtEntry[];
    trackId?: string;
};

export const EDITOR_COMMAND_OPS = [
    "addClip",
    "moveClip",
    "trimClip",
    "splitClip",
    "removeClip",
    "setClipProperty",
    "addSubtitle",
    "removeSubtitle",
    "rebuildSubtitleClips",
    "addTrack",
    "removeTrack",
    "setTrackFlag",
] as const;

export { TRACK_KIND_BASE_LABELS } from "@/lib/timeline/editor-command-handlers";

export function createEditorCommandRegistry(): EditorCommandRegistry {
    const handlers = new Map<string, CommandHandler>(BUILTIN_HANDLERS);
    return {
        register: (op, handler) => {
            if (typeof op !== "string" || op.length === 0) throw new Error("edit command op must be a non-empty string");
            handlers.set(op, handler);
        },
        apply: (state, cmd) => {
            if (typeof cmd !== "object" || cmd === null || typeof cmd.op !== "string") {
                throw new Error("edit command must be { op, payload }");
            }
            const handler = handlers.get(cmd.op);
            if (!handler) throw new Error(`unknown edit command op "${cmd.op}"`);
            return handler(state, cmd.payload);
        },
        knownOps: () => [...handlers.keys()],
    };
}

let sharedRegistry: EditorCommandRegistry | null = null;

export function getEditorCommandRegistry(): EditorCommandRegistry {
    sharedRegistry ??= createEditorCommandRegistry();
    return sharedRegistry;
}
