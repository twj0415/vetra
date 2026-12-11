/**
 * 浏览器本地持久化使用的全部 key，按功能分组。
 *
 * - 值保持各功能首次上线时的写法：改值会让用户已保存的偏好和本地缓存失效，必须同时写迁移。
 *   新增 key 一律用 `vetra:` 前缀。
 * - 同一个 key 可能写在 localStorage，也可能写在 localforage 的 app_state 表，由使用模块决定；
 *   按用户隔离的读写经 scopedLocalStorage / localForageStorageForScope 再加 scope 后缀。
 * - index.html 首帧脚本直接读取 themeStore 与 splashTaglineIndex，改值时同步修改 index.html。
 * - IndexedDB 库名与表名见 lib/localforage-storage.ts。
 */
export const STORAGE_KEYS = {
    // 工作区壳
    activeUserScope: "infinite-canvas:active-user-scope",
    themeStore: "infinite-canvas:theme_store",
    splashTaglineIndex: "vetra:splash-tagline-index",
    workspaceSidebarCollapsed: "infinite-canvas:workspace-sidebar-collapsed",

    // 配置与偏好
    aiConfig: "vetra:ai_config_store",
    creationPreferences: "vetra:creation_preferences",
    pluginStore: "infinite-canvas:plugin-store",
    skillFavorites: "infinite-canvas:skill-favorites",

    // 素材
    assetStore: "infinite-canvas:asset_store",
    assetStoreDrafts: "infinite-canvas:asset_store_drafts",
    assetFolders: "infinite-canvas:asset-folders",

    // 画布数据
    canvasStore: "infinite-canvas:canvas_store",
    canvasFolders: "infinite-canvas:canvas_folders",
    canvasFolderPending: "infinite-canvas:canvas_folder_pending",
    canvasHistory: "infinite-canvas:deleted_history_store",
    canvasSyncDraftIndex: "infinite-canvas:sync-draft-index",
    canvasNodesClipboard: "vetra:nodes-clipboard",
    canvasGraphTrace: "vetra:canvas-graph-trace:v1",

    // 画布外观与界面偏好
    canvasTheme: "infinite-canvas:canvas-theme:v2",
    /** v2：旧 key 可能存着已废弃的跟随系统主题写入的浅色值，换 key 后从默认深色重新开始。 */
    canvasAppearanceDefault: "infinite-canvas:canvas-appearance-default:v2",
    canvasFocusMode: "canvas-focus-mode-v2",
    canvasMediaPerformanceMode: "canvas-media-performance-mode",
    canvasMinimap: "canvas:minimap",
    canvasSnapToGrid: "canvas:snap-to-grid",
    canvasShowConnections: "canvas:show-connections",
    canvasConnectionsHintDismissed: "canvas:connections-hint-dismissed",
    canvasStyleFavorites: "canvas:style-library:favorites",
    canvasStyleRecent: "canvas:style-library:recent",
    canvasStyleProfiles: "canvas:style-library:profiles",

    // 画布助手
    assistantOpen: "canvas:assistant-open",
    assistantWidth: "canvas:assistant-width",
    assistantPermission: "canvas:assistant-permission",
    assistantProposals: "canvas:assistant-proposals",
    assistantWindow: "canvas:assistant-window:v1",

    // 创作
    creationConversations: "creation-conversations-v1",
    creationConversationDrafts: "creation-conversation-drafts-v1",
    creationConversationDraftIndex: "creation-conversation-drafts-v1:index",
    creationConversationTombstones: "creation-conversation-tombstones-v1",
    /** 旧版本把整个灵感库存在这个 IndexedDB 键里，只用于一次性迁移。 */
    creationInspirationsLegacy: "creation-inspirations-v1",

} as const;

/** 按对象拼接的 key：完整 key = 前缀 + 对象标识。 */
export const STORAGE_KEY_PREFIXES = {
    canvasSyncDraft: "infinite-canvas:sync-drafts:",
    canvasDocumentJournal: "canvas-document-journal:",
    projectCover: "vetra-project-cover:",
    projectChapters: "canvas-project-chapters:",
    pluginStorage: "infinite-canvas:plugin-storage:",
    generationEffect: "infinite-canvas:generation-effect:",
} as const;

/** 跨标签页互斥用的 Web Locks 名称前缀，后接用户 scope 等标识。 */
export const BROWSER_LOCK_PREFIXES = {
    canvasGenerationStorage: "infinite-canvas:canvas-generation-storage-lock:",
    generationAssetStorage: "infinite-canvas:generation-asset-storage-lock:",
    generationArtifactCommit: "infinite-canvas:generation-artifact-commit-lock:",
    generationEffect: "infinite-canvas:generation-effect-lock:",
} as const;
