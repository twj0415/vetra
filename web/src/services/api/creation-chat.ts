import { compactApiParams, http } from "./request";
import { executeWorkspaceOperation } from "./operations";
import { createClientId } from "@/lib/client-id";
import type { CreateTaskInput, GenerationTask } from "./task-center";
import type { GenerationReferenceRole } from "./agent-assistant";
import type { CapturedUserScope } from "@/lib/user-scope-guard";

export type CreationGenerationIntent = { operation: "create" | "edit" | "reference"; references: Array<{ resourceId: string; role: GenerationReferenceRole }> };
export type CreationDraft = { id: string; conversationId: string; expectedRevision: number; kind: "image" | "video"; prompt: string; model?: string; count: number; useDefaultCount?: boolean; options?: Record<string, string>; references?: string[]; intent?: CreationGenerationIntent };
export type CreationDraftDetail = { run: { id: string; conversationId: string; originTurnId?: string; revision: number; status: string; createdAt: string; state: CreationDraft }; submissions: Array<{ id: string; itemKey?: string; taskId?: string; task?: GenerationTask; revokedAt?: string }> };
export type CreationQuote = { snapshotHash: string; revision: number; count: number; model: string; fee: number | null; feeNote: string };
export const creationChatApi = {
    removeOutput: (id: string, submissionId: string, outputIndex: number, expectedScope: CapturedUserScope) => http.delete<GenerationTask>(`/creation-runs/${encodeURIComponent(id)}/submissions/${encodeURIComponent(submissionId)}/outputs/${outputIndex}`, { expectedScope }),
    resolve: (conversationId: string, clientRequestId: string) => http.post<CreationDraftDetail>(`/creation-conversations/${encodeURIComponent(conversationId)}/generation-requests/${encodeURIComponent(clientRequestId)}/resolve`),
    generate: (conversationId: string, clientRequestId: string, draft: CreationDraft, request: CreateTaskInput, originTurnId?: string) => http.post<CreationDraftDetail>(`/creation-conversations/${encodeURIComponent(conversationId)}/generate`, { clientRequestId, originTurnId, draft, request }),
    receipt: (conversationId: string, clientRequestId: string) => http.get<CreationDraftDetail>(`/creation-conversations/${encodeURIComponent(conversationId)}/generation-requests/${encodeURIComponent(clientRequestId)}`),
    get: (id: string) => http.get<CreationDraftDetail>(`/creation-runs/${encodeURIComponent(id)}`),
    list: (conversationId: string, signal?: AbortSignal, beforeDraftId?: string) => http.get<CreationDraftDetail[]>(`/creation-conversations/${encodeURIComponent(conversationId)}/drafts`, { signal, params: compactApiParams({ beforeDraftId }) }),
    save: async (draft: CreationDraft, operationId = createClientId()) => (await executeWorkspaceOperation<CreationDraftDetail>("creation.draft.upsert", { opId: operationId, params: draft })).result,
    prepare: (id: string, revision: number, count: number, request: CreateTaskInput) => http.post<CreationQuote>(`/creation-drafts/${encodeURIComponent(id)}/prepare`, { revision, count, request }),
    confirm: (id: string, revision: number, count: number, request: CreateTaskInput, snapshotHash: string) => http.post<GenerationTask[]>(`/creation-drafts/${encodeURIComponent(id)}/confirm`, { revision, count, request, snapshotHash }),
    cancel: (id: string, revision: number) => http.post<CreationDraftDetail>(`/creation-drafts/${encodeURIComponent(id)}/cancel`, { revision }),
};
