// Browser fixtures provide host capabilities at the module boundary.
import type { DesktopStorageUsage, ReferenceStorageConfig, DesktopUpdateBinding } from "@/services/desktop-runtime";

export const DESKTOP_UPDATE_STATUSES = ["disabled", "idle", "checking", "available", "downloading", "ready", "installing", "error"] as const;
type Fixture = DesktopUpdateBinding & {
    StorageSettings(): Promise<DesktopStorageUsage>;
    ChooseStorageDirectory(): Promise<string>;
    MigrateStorage(target: string): Promise<unknown>;
    CleanupPreviousStorage(): Promise<DesktopStorageUsage>;
    ReferenceStorageSettings(): Promise<ReferenceStorageConfig>;
    SaveReferenceStorage(value: ReferenceStorageConfig & { secretAccessKey: string }): Promise<ReferenceStorageConfig>;
    TestReferenceStorage(): Promise<void>;
    UploadReferenceMedia(ids: string[], signal?: AbortSignal): Promise<Record<string, string>>;
};
const fixture = () => (window as Window & { desktopFixture?: Fixture }).desktopFixture;
export const getDesktopStorageBinding = fixture;
export const getDesktopReferenceStorageBinding = fixture;
export const getDesktopUpdateBinding = fixture;
export function uploadDesktopReferenceMedia(ids: string[], signal?: AbortSignal) {
    const binding = fixture();
    if (!binding) throw new Error("Missing desktop fixture");
    return binding.UploadReferenceMedia(ids, signal);
}

