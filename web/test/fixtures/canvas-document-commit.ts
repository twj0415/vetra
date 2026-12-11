import { canonicalize } from "json-canonicalize";
import type { CanvasDocumentFieldChange } from "@/lib/canvas/canvas-document-changes";

export type CanvasCommitParams = {
    canvasId?: string;
    expectedRevision?: number;
    document?: Record<string, unknown>;
    changes?: CanvasDocumentFieldChange[];
};

export function applyCanvasCommitFixture<T extends Record<string, any>>(
    current: T | null | undefined,
    params: CanvasCommitParams,
    conflict: () => Error = () => new Error("revision_conflict"),
): T {
    if (params.document) return structuredClone(params.document) as T;
    if (!current || !params.changes) throw new Error("画布提交测试缺少基线或改动");
    const document = structuredClone(current);
    for (const { path, before, after } of params.changes) {
        let target: Record<string, any> | undefined = document;
        for (const key of path.slice(0, -1)) {
            target = Array.isArray(target) ? target.find(item => item.id === key) : target?.[key];
        }
        if (!target) throw conflict();
        const key = path.at(-1)!;
        const index = Array.isArray(target) ? target.findIndex(item => item.id === key) : null;
        const value = index === null ? target[key] : target[index];
        if (canonicalize(value) === canonicalize(after)) continue;
        if (canonicalize(value) !== canonicalize(before)) throw conflict();
        if (Array.isArray(target)) {
            if (after === undefined) target.splice(index!, 1);
            else target.push(structuredClone(after));
        } else if (after === undefined) {
            delete target[key];
        } else {
            target[key] = structuredClone(after);
        }
    }
    return document;
}
