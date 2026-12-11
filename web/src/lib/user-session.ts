import { localForageStorage } from "@/lib/localforage-storage";
import { normalizeLocalAsset, normalizeLocalCanvasProject } from "@/lib/local-workspace-migration";
import { scopedLocalStorage, setActiveUserScope } from "@/lib/user-scope";
import { useCanvasHistoryStore } from "@/stores/canvas/use-canvas-history-store";
import { flushCanvasStorePersistence, useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { captureUserScope } from "@/lib/user-scope-guard";
import { flushAssetStorePersistence, useAssetStore } from "@/stores/use-asset-store";
import { preserveLegacyCacheOnlyAssetDrafts, usesWorkspaceAssetLibraryApi } from "@/services/workspace-asset-read";
import { defaultConfig, normalizeConfigSnapshot, useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { useCreationPreferencesStore } from "@/stores/use-creation-preferences-store";
import { usePluginStore } from "@/stores/use-plugin-store";
import { defaultFeatureAvailability, useUserStore } from "@/stores/use-user-store";
import type { WorkspaceBootstrapPayload } from "@/services/api/workspace";
import { setWorkspaceCapabilitySnapshot } from "@/services/workspace-mode";
import { withGenerationConsumersPaused } from "@/services/generation-consumer-lifecycle";
import { STORAGE_KEYS } from "@/constants/storage-keys";

/**
 * Hydrate the one implicit local workspace. This is deliberately not an auth
 * session: it only selects the persistence namespace and restores local stores.
 */
export async function applyUserSession(payload: WorkspaceBootstrapPayload) {
    // Drain old result writers before changing the persistence namespace or stores.
    return withGenerationConsumersPaused(() => hydrateLocalWorkspace(payload));
}

async function hydrateLocalWorkspace(payload: WorkspaceBootstrapPayload) {
    useUserStore.getState().setHydrated(false);
    setWorkspaceCapabilitySnapshot({
        contractVersion: payload.contractVersion,
        profile: "local",
        capabilities: payload.capabilities,
    });

    try {
        await Promise.all([flushCanvasStorePersistence(), flushAssetStorePersistence()]);
        setActiveUserScope(payload.workspace.id);

        const [persistedCanvas, persistedCanvasHistory, persistedAssets, persistedPlugins] = await Promise.all([
            localForageStorage.getItem(STORAGE_KEYS.canvasStore),
            localForageStorage.getItem(STORAGE_KEYS.canvasHistory),
            localForageStorage.getItem(STORAGE_KEYS.assetStore),
            localForageStorage.getItem(STORAGE_KEYS.pluginStore),
        ]);
        const persistedConfig = scopedLocalStorage.getItem(STORAGE_KEYS.aiConfig);
        const persistedCreationPreferences = scopedLocalStorage.getItem(STORAGE_KEYS.creationPreferences);

        usePluginStore.setState({ hydrated: false, runtimeStatuses: {}, pluginStates: {} });
        useUserStore.getState().setUser(payload.user);
        useUserStore.getState().setStorageMode("local");
        useUserStore.getState().setRuntimeLimits(payload.runtimeLimits);
        useUserStore.getState().setFeatures({ ...defaultFeatureAvailability, ...payload.features });

        await Promise.all([
            useCanvasStore.persist.rehydrate(),
            useCanvasHistoryStore.persist.rehydrate(),
            useAssetStore.persist.rehydrate(),
            useConfigStore.persist.rehydrate(),
            usePluginStore.persist.rehydrate(),
            useCreationPreferencesStore.persist.rehydrate(),
        ]);

        useConfigStore.getState().replaceConfig(localWorkspaceConfig(useConfigStore.getState().config));
        useCanvasStore.setState((state) => ({ projects: state.projects.map(normalizeLocalCanvasProject) }));
        useAssetStore.setState((state) => ({ assets: state.assets.map(normalizeLocalAsset) }));

        // Zustand keeps the previous in-memory value when a scoped snapshot is
        // absent, so every empty local namespace must be reset explicitly.
        if (!persistedCanvas) useCanvasStore.setState({ projects: [] });
        if (!persistedCanvasHistory) useCanvasHistoryStore.setState({ deletedProjects: [] });
        if (!persistedAssets) useAssetStore.setState({ assets: [] });
        if (usesWorkspaceAssetLibraryApi()) {
            try {
                await preserveLegacyCacheOnlyAssetDrafts(captureUserScope());
            } catch {
                // 查询失败不能当成「库是空的」。素材页会单独展示读取失败。
            }
        }
        if (!persistedPlugins) usePluginStore.setState({ installations: [], runtimeStatuses: {}, pluginStates: {} });
        if (!persistedCreationPreferences) useCreationPreferencesStore.setState({ preferences: {} });
        if (!persistedConfig) useConfigStore.getState().replaceConfig(localWorkspaceConfig(defaultConfig));
    } finally {
        useUserStore.getState().setHydrated(true);
    }
}

export function localWorkspaceConfig(config: AiConfig): AiConfig {
    return normalizeConfigSnapshot({
        config: {
            ...config,
            runningHub: { ...defaultConfig.runningHub },
        },
    }).config;
}
