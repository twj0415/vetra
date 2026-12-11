import localforage from "localforage";
import { assertUserScope, type CapturedUserScope } from "@/lib/user-scope-guard";
import { ApiError } from "@/services/api/request";

const confirmations = localforage.createInstance({ name: "vetra-creation-confirmation", storeName: "pending" });
const retries = localforage.createInstance({ name: "vetra-creation-confirmation", storeName: "retries" });

export type CreationRetryRequest = { requestId: string; conversationId: string };

export async function readCreationRetry(taskId: string, scope: CapturedUserScope) {
    const request = await retries.getItem<CreationRetryRequest>(`${scope.userScope}:${taskId}`);
    assertUserScope(scope);
    return request;
}

export async function writeCreationRetry(taskId: string, request: CreationRetryRequest | null, scope: CapturedUserScope) {
    assertUserScope(scope);
    const key = `${scope.userScope}:${taskId}`;
    if (request) await retries.setItem(key, request);
    else await retries.removeItem(key);
    assertUserScope(scope);
}

// Store only identity and revision; never persist the executable request or credentials.
export async function readCreationConfirmation(id: string, scope: CapturedUserScope) {
    const revision = await confirmations.getItem<number>(`${scope.userScope}:${id}`);
    assertUserScope(scope);
    return revision;
}

export async function markCreationConfirmation(id: string, revision: number | null, scope: CapturedUserScope) {
    assertUserScope(scope);
    const key = `${scope.userScope}:${id}`;
    if (revision === null) await confirmations.removeItem(key);
    else await confirmations.setItem(key, revision);
    assertUserScope(scope);
}

export function creationConfirmationRejected(error: unknown) {
    return error instanceof ApiError && Boolean(error.code)
        && [400, 401, 403, 404, 409, 422, 429].includes(error.status || 0);
}
