import { useSyncExternalStore } from "react";

import { getActiveUserScopeEpoch, subscribeUserScope } from "@/lib/user-scope";
import {
    assertUserScope,
    isUserScopeAbandonedError,
    userScopeMatches,
    type CapturedUserScope,
} from "@/lib/user-scope-guard";
import { ASSET_QUERY_ROOTS } from "@/constants/query-keys";

export type AssetViewQueryCache = {
    removeQueries: (filters: { queryKey: readonly unknown[] }) => void;
};

export function dropStaleAssetViewQueries(queryClient: AssetViewQueryCache) {
    for (const root of Object.values(ASSET_QUERY_ROOTS)) queryClient.removeQueries({ queryKey: [root] });
}

export function subscribeAssetViewScope(queryClient: AssetViewQueryCache, onStoreChange: () => void) {
    return subscribeUserScope(() => {
        dropStaleAssetViewQueries(queryClient);
        onStoreChange();
    });
}

export function useAssetViewGeneration(queryClient: AssetViewQueryCache) {
    return useSyncExternalStore(
        (onStoreChange) => subscribeAssetViewScope(queryClient, onStoreChange),
        getActiveUserScopeEpoch,
        getActiveUserScopeEpoch,
    );
}

export function assetViewQueryKey(root: string, entry: CapturedUserScope, ...parts: unknown[]) {
    return [root, entry.userScope, entry.epoch, ...parts] as const;
}

export function assetLibraryQueryKey(entry: CapturedUserScope, ...parts: unknown[]) {
    return assetViewQueryKey(ASSET_QUERY_ROOTS.library, entry, ...parts);
}

export function assetFolderQueryKey(entry: CapturedUserScope, ...parts: unknown[]) {
    return assetViewQueryKey(ASSET_QUERY_ROOTS.folders, entry, ...parts);
}

export function assetPickerQueryKey(entry: CapturedUserScope, ...parts: unknown[]) {
    return assetViewQueryKey(ASSET_QUERY_ROOTS.picker, entry, ...parts);
}

export function capturedScopeFromAssetQueryKey(queryKey: readonly unknown[]): CapturedUserScope | undefined {
    const userScope = queryKey[1];
    const epoch = queryKey[2];
    if (typeof userScope !== "string" || typeof epoch !== "number") return undefined;
    return { userScope, epoch };
}

export function expectedScopeFromQueryKey(queryKey: readonly unknown[]): CapturedUserScope {
    const captured = capturedScopeFromAssetQueryKey(queryKey);
    if (!captured) throw new Error("素材查询缺少账号世代");
    return captured;
}

export function sameAssetViewEpoch(queryKey: readonly unknown[] | undefined, entry: CapturedUserScope) {
    const previous = queryKey ? capturedScopeFromAssetQueryKey(queryKey) : undefined;
    return Boolean(previous && previous.userScope === entry.userScope && previous.epoch === entry.epoch);
}

export function keepAssetViewPlaceholder<T>(
    previousData: T | undefined,
    previousQuery: { queryKey: readonly unknown[] } | undefined,
    entry: CapturedUserScope,
): T | undefined {
    if (!sameAssetViewEpoch(previousQuery?.queryKey, entry)) return undefined;
    return previousData;
}

export function mergeHistoryLibraryAssets<T extends { id: string; status?: string }>(current: T[], next: T[], page: number): T[] {
    const pageItems = next.filter((asset) => asset.status !== "archived");
    const merged = page <= 1 ? pageItems : [...current, ...pageItems.filter((asset) => !current.some((item) => item.id === asset.id))];
    return merged.filter((asset) => asset.status !== "archived");
}

export function shouldSuppressAssetViewError(error: unknown, expected: CapturedUserScope) {
    return isUserScopeAbandonedError(error) || !userScopeMatches(expected);
}

export async function runAssetViewAction<T>(
    expected: CapturedUserScope,
    action: (expected: CapturedUserScope) => Promise<T>,
): Promise<T | undefined> {
    try {
        assertUserScope(expected);
        const value = await action(expected);
        assertUserScope(expected);
        return value;
    } catch (error) {
        if (shouldSuppressAssetViewError(error, expected)) return undefined;
        throw error;
    }
}

