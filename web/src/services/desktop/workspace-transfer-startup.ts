import { http } from "@/services/api/request";
import { desktopRuntimeSession } from "./runtime-session";
import { restoreWorkspaceTransfer, type PendingTransfer } from "./workspace-transfer";

const snapshotPath = "/desktop/browser-snapshot";

export async function importStagedWorkspaceTransfer() {
    const session = desktopRuntimeSession.capture();
    const load = async () => {
        const pending = await http.get<PendingTransfer | null>(snapshotPath, { timeout: 120_000, signal: session.signal });
        if (!pending) return;
        await restoreWorkspaceTransfer(session.workspaceId, pending, async (snapshotId, digest) => {
            const response = await http.raw<Blob>({ method: "get", url: `${snapshotPath}/chunks/${snapshotId}/${digest}`,
                responseType: "blob", timeout: 120_000, signal: session.signal });
            return response.data;
        }, async (snapshotId, collection, checksum, conflicts) => {
            await http.put(`${snapshotPath}/receipt`, { snapshotId, collection, checksum, conflicts }, { timeout: 120_000, signal: session.signal });
        }, session.signal);
        session.signal.throwIfAborted();
    };
    if (!navigator.locks) throw new Error("桌面工作区无法锁定数据迁移");
    await navigator.locks.request("vetra:workspace-transfer", { signal: session.signal }, load);
}
