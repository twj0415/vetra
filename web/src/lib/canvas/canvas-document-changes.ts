import { canonicalize } from "json-canonicalize";
import { canvasContentSnapshot } from "./canvas-content";
import type { CanvasProject } from "@/stores/canvas/use-canvas-store";

export type CanvasDocumentFieldChange = { path: string[]; before?: unknown; after?: unknown };

function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function itemsById(value: unknown) {
    const items = new Map<string, Record<string, unknown>>();
    if (value == null) return items;
    if (!Array.isArray(value)) return null;
    for (const item of value) {
        if (!isObject(item) || typeof item.id !== "string" || !item.id || items.has(item.id)) return null;
        items.set(item.id, item);
    }
    return items;
}

export function canvasDocumentChanges(base: CanvasProject, project: CanvasProject): CanvasDocumentFieldChange[] {
    const snapshot = (value: CanvasProject) => {
        const { id: _id, createdAt: _createdAt, ...content } = canvasContentSnapshot(value);
        return JSON.parse(JSON.stringify(content)) as Record<string, unknown>;
    };
    const before = snapshot(base);
    const after = snapshot(project);
    const changes: CanvasDocumentFieldChange[] = [];

    function compare(path: string[], oldValue: unknown, newValue: unknown) {
        if (oldValue === newValue || canonicalize(oldValue) === canonicalize(newValue)) return;
        if (path.length < 32 && isObject(oldValue) && isObject(newValue) && !Object.hasOwn(oldValue, "") && !Object.hasOwn(newValue, "")) {
            compareFields(path, oldValue, newValue);
        } else {
            changes.push({ path, before: oldValue, after: newValue });
        }
    }

    function compareFields(path: string[], oldFields: Record<string, unknown>, newFields: Record<string, unknown>) {
        for (const key of new Set([...Object.keys(oldFields), ...Object.keys(newFields)])) {
            compare([...path, key], Object.hasOwn(oldFields, key) ? oldFields[key] : undefined, Object.hasOwn(newFields, key) ? newFields[key] : undefined);
        }
    }

    for (const key of ["nodes", "connections"]) {
        const oldItems = itemsById(before[key]);
        const newItems = itemsById(after[key]);
        if (!oldItems || !newItems) continue;
        const retained = [...oldItems.keys()].filter(id => newItems.has(id));
        const added = [...newItems.keys()].filter(id => !oldItems.has(id));
        if ([...newItems.keys()].some((id, index) => id !== (retained[index] ?? added[index - retained.length]))) continue;
        for (const id of new Set([...oldItems.keys(), ...newItems.keys()])) {
            compare([key, id], oldItems.get(id), newItems.get(id));
        }
        delete before[key];
        delete after[key];
    }
    compareFields([], before, after);
    return changes;
}
