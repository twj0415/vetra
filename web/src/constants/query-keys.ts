/**
 * TanStack Query 的 key。同一份数据的读取、失效与写入都从这里取，避免各处手写数组时某一段写错。
 *
 * 素材视图的 key 还带用户 scope 与世代，由 components/assets/asset-view-session.ts 以 ASSET_QUERY_ROOTS 为根构造和解析。
 */
export const QUERY_KEYS = {
    accountFileStorageUsage: ["account-file-storage-usage"],
    agentClients: ["agent-clients"],
    modelCallHealth: ["model-call-health"],
    styleProfiles: ["style-profiles"],
    /** 侧栏角标与创作页共用：标记已读后就地失效，角标不会比列表晚一个轮询周期。 */
    creationConversationSummary: (accountId: string) => ["creation-conversation-summary", accountId],
    pluginRuntime: (userId: string) => ["plugin-runtime", userId],
    projects: (userId: string | undefined) => ["projects", userId],
    project: (projectId: string) => ["project", projectId],
    projectUnit: (projectId: string, unitId: string) => ["project-unit", projectId, unitId],
    canvasLibrary: (userId: string | undefined, ...filters: unknown[]) => ["canvas-library", userId, ...filters],
    canvasActiveTasks: (projectId: string) => ["canvas-active-tasks", projectId],
    canvasGenerationHistory: (scope: string, projectId: string | undefined) => ["canvas-generation-history", scope, projectId],
    taskDetails: (scope: string, taskId: string | undefined) => ["task-details", scope, taskId],
} as const;

export const ASSET_QUERY_ROOTS = {
    library: "asset-library",
    folders: "asset-folders",
    picker: "asset-picker",
} as const;
