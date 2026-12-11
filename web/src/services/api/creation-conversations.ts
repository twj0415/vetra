import { compactApiParams, http } from "./request";

export type CreationConversationDocument = {
    id: string;
    title?: string;
    updatedAt?: string;
    canvasId?: string;
    messages: Array<Record<string, unknown> & { id: string; role: "user" | "assistant" }>;
    [key: string]: unknown;
};

/** 列表派生状态：只描述“需要用户注意什么”，不替代任务自身的状态机。 */
export type CreationConversationStatus = "idle" | "running" | "uncertain" | "failed" | "completed";

export type CreationConversationRecord = {
    runtimeKind?: string;
    runtimeSessionId?: string;
    id: string;
    revision: number;
    updatedAt: string;
    deleted?: boolean;
    document?: CreationConversationDocument;
    status?: CreationConversationStatus;
    unread?: boolean;
    lastActiveAt?: string;
    lastViewedAt?: string;
    archivedAt?: string;
    purgedAt?: string;
};

export type CreationConversationList = {
    conversations: CreationConversationRecord[];
    deletedIds: string[];
};

export type CreationConversationSummary = {
    unread: number;
    running: number;
};

export type CreationConversationImportResult = {
    imported: boolean;
    id: string;
    deleted?: boolean;
    conversation: CreationConversationRecord;
};

const path = (id: string) => `/creation-conversations/${encodeURIComponent(id)}`;

export const creationConversationsApi = {
    create: () => http.post<CreationConversationRecord>("/creation-conversations", {}),
    rename: (id: string, expectedRevision: number, title: string) => http.patch<CreationConversationRecord>(path(id), { expectedRevision, title }),
    list: (signal?: AbortSignal) => http.get<CreationConversationList>("/creation-conversations", { signal }),
    get: (id: string, signal?: AbortSignal) => http.get<CreationConversationRecord>(path(id), { signal }),
    put: (id: string, input: { expectedRevision: number; document: CreationConversationDocument }, signal?: AbortSignal) =>
        http.put<CreationConversationRecord>(path(id), input, { signal }),
    remove: (id: string, expectedRevision: number, signal?: AbortSignal) =>
        http.delete<CreationConversationRecord>(path(id), { params: compactApiParams({ expectedRevision }), signal }),
    importLegacy: (input: { operationId: string; hash?: string; document: CreationConversationDocument }, signal?: AbortSignal) =>
        http.post<CreationConversationImportResult>("/creation-conversations/import", input, { signal }),
    summary: (signal?: AbortSignal) => http.get<CreationConversationSummary>("/creation-conversations/summary", { signal }),
    markViewed: (id: string, signal?: AbortSignal) => http.post<CreationConversationRecord>(`${path(id)}/read`, {}, { signal }),
    archive: (id: string, signal?: AbortSignal) => http.post<CreationConversationRecord>(`${path(id)}/archive`, {}, { signal }),
    unarchive: (id: string, signal?: AbortSignal) => http.post<CreationConversationRecord>(`${path(id)}/unarchive`, {}, { signal }),
};
