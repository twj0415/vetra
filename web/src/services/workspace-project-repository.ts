import { workspaceCapabilities } from "@/services/workspace-mode";
import { createLocalCanvasProject, deleteLocalCanvasProjects, restoreDeletedLocalCanvasProject } from "@/services/local-workspace-repository";
import { createCanvasProjectWithRemoteSync, deleteCanvasProjectsWithRemoteSync } from "@/services/local-workspace-sync";
import { useCanvasStore, type CanvasProject } from "@/stores/canvas/use-canvas-store";

type InitialCanvasContent = Partial<Pick<CanvasProject, "nodes" | "connections" | "chatSessions" | "activeChatId">>;

/**
 * Single project-storage boundary for workspace UI code.
 * Local mode writes only to the local repository; hosted mode keeps the
 * existing remote-sync implementation and its retry semantics.
 */
export async function createWorkspaceCanvasProject(title: string, projectId?: string, initialContent?: InitialCanvasContent, workspaceProjectId?: string) {
    if (workspaceCapabilities().local) {
        const local = await createLocalCanvasProject(title, projectId, initialContent, workspaceProjectId);
        return { ...local, syncError: undefined as undefined };
    }
    const created = await createCanvasProjectWithRemoteSync(title, projectId, initialContent);
    if (workspaceProjectId) useCanvasStore.getState().updateProject(created.id, { workspaceProjectId });
    return created;
}

export async function deleteWorkspaceCanvasProjects(ids: readonly string[]) {
    if (workspaceCapabilities().local) return deleteLocalCanvasProjects(ids);
    return deleteCanvasProjectsWithRemoteSync([...ids]);
}

/** 两种模式的删除都会删掉后端画布，恢复统一按新建写回后端，成功后才回到项目列表。 */
export function restoreWorkspaceCanvasProject(snapshot: CanvasProject) {
    return restoreDeletedLocalCanvasProject(snapshot);
}
