import type { CanvasNodeData } from "@/types/canvas";

/** Apply an attempt's output state without reverting edits made while it prepared. */
export function rebaseCanvasGenerationTarget(live: CanvasNodeData, planned: CanvasNodeData, captured: CanvasNodeData | undefined): CanvasNodeData {
    const metadata = { ...live.metadata, ...planned.metadata };
    // Copied snapshot fields are not new writes. Keep newer live output or
    // configuration, while this attempt still owns its loading state.
    for (const key of Object.keys(planned.metadata || {}) as Array<keyof NonNullable<CanvasNodeData["metadata"]>>) {
        if (key !== "status" && Object.hasOwn(captured?.metadata || {}, key)
            && JSON.stringify(planned.metadata?.[key]) === JSON.stringify(captured?.metadata?.[key])) {
            if (Object.hasOwn(live.metadata || {}, key)) Object.assign(metadata, { [key]: live.metadata?.[key] });
            else delete metadata[key];
        }
    }
    // The attempt deliberately clears the previous output/task. A spread alone
    // restores those deleted keys; delete only when the live value is still the
    // captured one, so preparation cannot erase a newer edit or result.
    for (const key of Object.keys(captured?.metadata || {}) as Array<keyof NonNullable<CanvasNodeData["metadata"]>>) {
        if (!Object.hasOwn(planned.metadata || {}, key)
            && JSON.stringify(live.metadata?.[key]) === JSON.stringify(captured?.metadata?.[key])) delete metadata[key];
    }
    for (const key of ["prompt", "composerContent"] as const) {
        if (live.metadata?.[key] !== captured?.metadata?.[key]) metadata[key] = live.metadata?.[key];
    }
    return { ...live, metadata, title: live.title !== captured?.title ? live.title : planned.title };
}
