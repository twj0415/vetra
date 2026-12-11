import { desktopRuntimeSession, parseRuntimeBootstrap } from "./runtime-session";
import { appQueryClient } from "@/lib/query-client";
import { usesNativeHashRouting } from "@/lib/app-routing";
import type { ExportBatchReceipt, ExportItem } from "./control.generated";
import type { DesktopStorageUsage, DesktopUpdateState } from "../desktop-runtime";
import type { DesktopWindowControls } from "../desktop-window-frame";

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

export type DesktopCloseState =
    | { state: "idle" | "draining" }
    | { state: "saving" | "blocked" | "timed_out"; ticket: number };

export function readDesktopCloseState() {
    return getInvoke()<{ close: DesktopCloseState | null }>("runtime_status").then(({ close }) => close);
}

export function resolveDesktopClose(ticket: number, decision: "saved" | "blocked" | "cancelled", epoch?: number) {
    return getInvoke()<void>("runtime_resolve_close", { ticket, decision, epoch });
}

export function isTauriWorkspaceDocument() {
    return typeof window !== "undefined" && usesNativeHashRouting()
        && ["/", "/index.html"].includes(window.location.pathname) && !window.location.search;
}

function getInvoke(): Invoke {
    const invoke = (window as Window & { __TAURI__?: { core?: { invoke?: Invoke } } }).__TAURI__?.core?.invoke;
    if (!invoke) throw new Error("无法连接桌面宿主");
    return invoke;
}

async function runDesktopUpdate(action: "status" | "check" | "download" | "install" | "confirm_startup" | "open_logs") {
    try {
        return await getInvoke()<DesktopUpdateState>("desktop_update", { action });
    } catch (error) {
        if (action === "install" && error === "update_signature_invalid") {
            throw Object.assign(new Error("更新文件校验失败，请重新下载。"), { reason: error });
        }
        throw typeof error === "string" ? new Error(error) : error;
    }
}

export const tauriUpdates = {
    UpdateStatus: () => runDesktopUpdate("status"),
    CheckForUpdate: () => runDesktopUpdate("check"),
    DownloadUpdate: () => runDesktopUpdate("download"),
    InstallUpdate: async () => { await runDesktopUpdate("install"); },
    ConfirmUpdateStartup: async () => { await runDesktopUpdate("confirm_startup"); },
    OpenUpdateLogDirectory: async () => { await runDesktopUpdate("open_logs"); },
};

export const tauriWindowControls: DesktopWindowControls = {
    dragRegion: { "data-tauri-drag-region": "deep" },
    isMaximized: () => getInvoke()<boolean>("workspace_window_control", { action: "is_maximized" }),
    minimize: () => runWindowAction("minimize"),
    toggleMaximize: () => runWindowAction("toggle_maximize"),
    close: () => runWindowAction("close"),
};

function runWindowAction(action: "minimize" | "toggle_maximize" | "close") {
    void getInvoke()<null>("workspace_window_control", { action }).catch(() => undefined);
}

async function selectWorkspaceDirectory(): Promise<string> {
    const session = desktopRuntimeSession.capture();
    try {
        const path = await getInvoke()<string | null>("select_workspace_directory", { epoch: session.epoch });
        session.signal.throwIfAborted();
        return path ?? "";
    } catch (error) {
        if (error === "export_busy") throw new Error("另一个文件操作正在进行，请稍后重试");
        throw new Error("无法选择迁移目录，请稍后重试");
    }
}

type StorageOperation = { action: "usage" | "cleanup" } | { action: "migrate"; target: string };

async function storageOperation<T>(operation: StorageOperation): Promise<T> {
    const { epoch } = desktopRuntimeSession.capture();
    try {
        return await getInvoke()<T>("workspace_storage", { epoch, operation });
    } catch (error) {
        throw typeof error === "string" ? new Error(error) : error;
    }
}

export const tauriStorage = {
    StorageSettings: () => storageOperation<DesktopStorageUsage>({ action: "usage" }),
    ChooseStorageDirectory: selectWorkspaceDirectory,
    MigrateStorage: (target: string) => storageOperation<null>({ action: "migrate", target }),
    CleanupPreviousStorage: () => storageOperation<DesktopStorageUsage>({ action: "cleanup" }),
};

export function setTauriWindowTheme(theme: "light" | "dark", startup: boolean) {
    return getInvoke()<void>("set_workspace_theme", { theme, startup });
}

const saveErrors: Readonly<Record<string, string>> = {
    resource_unavailable: "没有可导出的本机文件",
    destination_invalid: "所选位置不能保存，请选择工作区之外、支持硬链接的本机文件夹（如 NTFS）",
    destination_exists: "目标文件已存在，请换一个文件名",
    export_busy: "有一个文件正在保存，请等待完成",
    export_not_started: "桌面后端已切换或正在关闭，未开始保存",
    export_interrupted: "保存已中断，目标文件未写入",
    export_write_failed: "无法写入所选位置，请检查空间和写入权限",
    disk_full: "所选磁盘空间不足",
    permission_denied: "没有所选文件夹的写入权限",
    invalid_export_batch: "每次最多保存 200 个本机文件",
    dialog_failed: "无法打开保存对话框",
};
const unknownSave = "无法确认保存结果，请先检查所选位置再重试";

const revealErrors: Readonly<Record<string, string>> = {
    resource_unavailable: "作品原文件不在本地或已不可用",
    reveal_not_started: "桌面后端已切换或正在关闭，未打开文件夹",
    reveal_busy: "另一个文件操作正在进行，请稍后重试",
};

export async function revealTauriOwnedMedia(resourceId: string): Promise<void> {
    const { epoch } = desktopRuntimeSession.capture();
    try {
        await getInvoke()<void>("reveal_owned_media", { resourceId, epoch });
    } catch (error) {
        throw new Error(typeof error === "string" && Object.hasOwn(revealErrors, error) ? revealErrors[error] : "无法在文件夹中显示作品");
    }
}

async function invokeSave(command: string, args: Record<string, unknown>, epoch = desktopRuntimeSession.capture().epoch): Promise<unknown> {
    try {
        return await getInvoke()<unknown>(command, { ...args, epoch });
    } catch (error) {
        throw new Error(typeof error === "string" && Object.hasOwn(saveErrors, error) ? saveErrors[error] : unknownSave);
    }
}

export async function saveTauriOwnedMedia(resourceId: string, fileName: string): Promise<"saved-to-disk" | "cancelled"> {
    return parseSingleSave(await invokeSave("save_owned_media", { resourceId, fileName }));
}

export async function saveTauriStagedArtifact(artifactId: string, fileName: string, epoch: number): Promise<"saved-to-disk" | "cancelled"> {
    return parseSingleSave(await invokeSave("save_staged_artifact", { artifactId, fileName }, epoch));
}

function parseSingleSave(result: unknown): "saved-to-disk" | "cancelled" {
    if (result === "saved") return "saved-to-disk";
    if (result === "cancelled") return "cancelled";
    throw new Error(unknownSave);
}

type BatchItemState = ExportBatchReceipt["items"][number];
const batchItemStates = new Set<string>(["saved", "resource_unavailable", "destination_invalid", "destination_exists", "write_failed", "disk_full", "permission_denied", "cancelled"]);

export async function saveTauriOwnedMediaBatch(items: ExportItem[]): Promise<BatchItemState[] | null> {
    const result = await invokeSave("save_owned_media_batch", { items });
    if (result === null) return null;
    if (!Array.isArray(result) || result.length !== items.length || !result.every((state: unknown) => typeof state === "string" && batchItemStates.has(state))) {
        throw new Error(unknownSave);
    }
    return result as BatchItemState[];
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function pollRuntimeStatus(invoke: Invoke) {
    for (let retry = 0; ; retry++) {
        try {
            return await invoke<{ state: string; epoch: number | null }>("runtime_status");
        } catch (error) {
            // WebView2 can return an empty binary error during a window transition.
            // Only retry this read; an actual host state or a persistent error stands.
            if (!(error instanceof ArrayBuffer) || error.byteLength !== 0 || retry >= 2) throw error;
            await pause(100);
        }
    }
}

async function monitorRuntime(invoke: Invoke, epoch: number, publishApiBase: (url: string) => void) {
    try {
        for (;;) {
            await pause(250);
            const status = await pollRuntimeStatus(invoke);
            if (status.state === "draining" || status.state === "stopped") {
                desktopRuntimeSession.invalidate("closing");
                return;
            }
            if (status.state === "recovering" || status.state === "starting") {
                desktopRuntimeSession.invalidate("recovering");
                continue;
            }
            if (status.state === "migrating") continue;
            if (status.state !== "ready" || status.epoch === null || status.epoch < epoch) break;
            if (status.epoch === epoch) continue;
            desktopRuntimeSession.invalidate("recovering");
            const bootstrap = await invoke<unknown>("runtime_bootstrap");
            if (bootstrap === null) continue;
            const candidate = parseRuntimeBootstrap(bootstrap);
            if (candidate.epoch !== status.epoch) continue;
            const session = desktopRuntimeSession.install(candidate);
            epoch = session.epoch;
            publishApiBase(session.baseURL);
            void appQueryClient.invalidateQueries();
        }
    } catch {
        // If the host cannot confirm readiness, do not keep admitting writes.
    }
    desktopRuntimeSession.invalidate();
}

export async function bootstrapTauriRuntime(publishApiBase: (url: string) => void) {
    const invoke = getInvoke();
    const deadline = performance.now() + 52_000;
    do {
        let bootstrap: unknown;
        try {
            bootstrap = await invoke<unknown>("runtime_bootstrap");
        } catch {
            throw new Error("桌面后端启动失败");
        }
        if (bootstrap !== null) {
            const session = desktopRuntimeSession.install(bootstrap);
            publishApiBase(session.baseURL);
            void monitorRuntime(invoke, session.epoch, publishApiBase);
            return typeof bootstrap === "object"
                && "restoreWorkspaceTransfer" in bootstrap
                && bootstrap.restoreWorkspaceTransfer === true;
        }
        await pause(200);
    } while (performance.now() < deadline);
    throw new Error("等待桌面后端就绪超时");
}
