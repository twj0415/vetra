import { captureUserScope, assertUserScope } from "@/lib/user-scope-guard";
import { prepareDesktopEditorsForUpdate } from "@/services/desktop-update-preparation";
import { persistDesktopWorkspaceStores, assertNoActiveDesktopSaves } from "@/services/desktop-update";
import { confirmDesktopCanvasWrites } from "@/services/local-workspace-repository";
import { desktopRuntimeSession } from "./runtime-session";

export async function prepareWorkspaceClose(attempt: AbortSignal) {
    const signal = AbortSignal.any([attempt, desktopRuntimeSession.capture().signal]);
    const scope = captureUserScope();
    const check = () => { signal.throwIfAborted(); assertUserScope(scope); };
    check();
    await prepareDesktopEditorsForUpdate(signal);
    check();
    await persistDesktopWorkspaceStores();
    await confirmDesktopCanvasWrites(scope, signal);
    await assertNoActiveDesktopSaves();
    check();
}
