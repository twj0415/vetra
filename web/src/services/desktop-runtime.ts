import { exposeDesktopApiBaseURL, http } from "@/services/api/request";
import { TAURI_WORKSPACE_ORIGIN } from "@/lib/app-routing";
import { getActiveUserScope, setActiveUserScope } from "@/lib/user-scope";
import { desktopRuntimeSession } from "./desktop/runtime-session";
import { applyDesktopWindowFrame, configureDesktopWindowControls } from "@/services/desktop-window-frame";
import { bootstrapTauriRuntime, isTauriWorkspaceDocument, tauriStorage, tauriUpdates, tauriWindowControls } from "./desktop/tauri-runtime";

export { readDesktopCloseState, resolveDesktopClose, type DesktopCloseState } from "./desktop/tauri-runtime";

export const DESKTOP_UPDATE_STATUSES = ["disabled", "idle", "checking", "available", "downloading", "ready", "installing", "error"] as const;

export type DesktopUpdateStatus = (typeof DESKTOP_UPDATE_STATUSES)[number];

export type DesktopUpdateState = {
	phase?: "downloading" | "verifying" | "preparing" | "restarting";


    installPrepared?: boolean;
    status: DesktopUpdateStatus;
    currentVersion: string;
    latestVersion: string;
    releaseNotes: string;
    downloadedBytes: number;
    totalBytes: number;
    bytesPerSecond: number;
    reconnecting: boolean;
    error: string;
};

export type DesktopUpdateBinding = {
    UpdateStatus?: () => Promise<DesktopUpdateState>;
	OpenUpdateLogDirectory?: () => Promise<void>;
    CheckForUpdate?: () => Promise<DesktopUpdateState>;
    DownloadUpdate?: () => Promise<DesktopUpdateState>;
    InstallUpdate?: () => Promise<void>;
    ConfirmUpdateStartup?: () => Promise<void>;
};

export type DesktopStorageUsage = { dataDir: string; usedBytes: number; freeBytes: number; previousDir?: string; previousBytes?: number };
export type ReferenceStorageConfig = { enabled: boolean; endpoint: string; bucket: string; region: string; accessKeyId: string; publicBaseURL: string; hasSecret: boolean };

export function getDesktopUpdateBinding(): DesktopUpdateBinding | undefined {
    if (!isTauriWorkspaceDocument() || window.location.origin !== TAURI_WORKSPACE_ORIGIN) return undefined;
    return tauriUpdates;
}

export function getDesktopStorageBinding() {
    return isTauriWorkspaceDocument() ? tauriStorage : undefined;
}

const referenceStoragePath = "/desktop/reference-storage";
const desktopReferenceStorage = {
    ReferenceStorageSettings: () => http.get<ReferenceStorageConfig>(referenceStoragePath),
    SaveReferenceStorage: (config: ReferenceStorageConfig & { secretAccessKey: string }) =>
        http.put<ReferenceStorageConfig>(referenceStoragePath, config),
    TestReferenceStorage: () => http.post<void>(`${referenceStoragePath}/test`, {}, { timeout: 80_000 }),
    UploadReferenceMedia: (resourceIds: string[], signal?: AbortSignal) =>
        http.post<Record<string, string>>(`${referenceStoragePath}/uploads`, { resourceIds }, { timeout: 610_000, signal }),
};

export function getDesktopReferenceStorageBinding() {
    return isTauriWorkspaceDocument() ? desktopReferenceStorage : undefined;
}

export function uploadDesktopReferenceMedia(ids: string[], signal?: AbortSignal) {
    const binding = getDesktopReferenceStorageBinding();
    if (!binding) throw new Error("当前应用不支持上传参考素材");
    return binding.UploadReferenceMedia(ids, signal);
}

export async function bootstrapDesktopRuntime() {
    if (!isTauriWorkspaceDocument()) return false;
    configureDesktopWindowControls(tauriWindowControls);
    applyDesktopWindowFrame({ windowFrame: "custom" });
    if (await bootstrapTauriRuntime(exposeDesktopApiBaseURL)) {
        const { importStagedWorkspaceTransfer } = await import("./desktop/workspace-transfer-startup");
        await importStagedWorkspaceTransfer();
    }
    const { workspaceId } = desktopRuntimeSession.capture();
    if (getActiveUserScope() !== workspaceId) setActiveUserScope(workspaceId);
    return true;
}
