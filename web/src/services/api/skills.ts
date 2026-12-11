import { ApiError, http, apiBaseURL, compactApiParams, serializeApiParams, type ApiParams } from "@/services/api/request";
import { getActiveUserScope } from "@/lib/user-scope";
import { assertUserScope, captureUserScope } from "@/lib/user-scope-guard";
import { APP_EVENTS } from "@/constants/events";

let availableSkillsRequest: { scope: string; promise: Promise<{ skills: Skill[] }> } | null = null;
let availableSkillsCache: { scope: string; value: { skills: Skill[] }; expiresAt: number } | null = null;

export type Skill = {
    skillId: string;
    skillName: string;
    description: string;
    instruction?: string;
    versionId: string;
    version: string;
    contentHash: string;
    fileCount: number;
    totalBytes: number;
    sourceType: "builtin" | "markdown" | "zip" | "github" | string;
    sourceUrl?: string;
    sourceRef?: string;
    sourceSubdir?: string;
    sourceCommit?: string;
    status: number;
    createdAt: string;
    updatedAt: string;
    tag: string;
    isOwner: boolean;
    managedBy?: "user" | "plugin" | "system";
    pluginId?: string;
    pluginVersion?: string;
    disabled?: boolean;
};

export type SkillCategory = { value: string; label: string };

export function getSkillFavorites() {
    return http.get<{ skillIds: string[] }>("/skills/favorites");
}

export function setSkillFavorite(id: string, enabled: boolean) {
    return http.put<{ enabled: boolean }>(`/skills/${encodeURIComponent(id)}/favorite`, { enabled });
}

export function importSkillFavorites(skillIds: string[]) {
    return http.post<{ skillIds: string[] }>("/skills/favorites/import", { skillIds });
}

export type SkillList = {
    skills: Skill[];
    totalCount: number;
    hasMore: boolean;
    nextOffset: number;
    page: number;
    pageSize: number;
    categories: SkillCategory[];
};

export type ListSkillsInput = {
    page?: number;
    pageSize?: number;
    search?: string;
    tag?: string;
};

export type SkillMutationInput = {
    skillName: string;
    description: string;
    instruction?: string;
    tag: string;
};

export type SkillPackageFile = {
    path: string;
    kind: "markdown" | "code" | "text" | "image" | "video" | "audio" | "binary" | string;
    mimeType: string;
    size: number;
    sha256: string;
};

export type SkillPackageFileContent = {
    file: SkillPackageFile;
    content: string;
    binary: boolean;
};

export type SkillPackageBundle = {
    skillId: string;
    name: string;
    description: string;
    versionId: string;
    version: string;
    contentHash: string;
    files: Array<{ path: string; mimeType: string; contentBase64: string }>;
};

export type SkillFileSearchResult = { path: string; line: number; snippet: string };

export type InstallSkillUploadInput = {
    file: File;
    sourceType?: "markdown" | "zip";
    name?: string;
    description?: string;
    tag?: string;
};

export function listSkills(input: ListSkillsInput = {}) {
    const params = serializeApiParams(compactApiParams(input as ApiParams));
    return http.get<SkillList>(`/skills?${params.toString()}`);
}

export function getSkill(id: string) {
    return http.get<{ skill: Skill }>(`/skills/${encodeURIComponent(id)}`);
}

export function copySkill(id: string) {
    return http.post<{ skill: Skill }>(`/skills/${encodeURIComponent(id)}/copy`).finally(invalidateAvailableSkillsCache);
}

export function setSkillDisabled(id: string, disabled: boolean) {
    return http.put<{ disabled: boolean }>(`/skills/${encodeURIComponent(id)}/disabled`, { disabled }).finally(invalidateAvailableSkillsCache);
}

// 收藏排序先于分页，避免收藏项被留在后面的页面。
export async function listSkillLibrary() {
    const expected = captureUserScope();
    const skills: Skill[] = [];
    let categories: SkillCategory[] = [];
    for (let page = 1; ; page += 1) {
        const result = await listSkills({ page, pageSize: 80 });
        assertUserScope(expected);
        skills.push(...result.skills);
        if (result.categories.length) categories = result.categories;
        if (!result.hasMore || !result.skills.length) break;
    }
    return { skills, categories };
}

export function listAvailableSkills() {
    const scope = getActiveUserScope();
    const now = Date.now();
    if (availableSkillsCache?.scope === scope && availableSkillsCache.expiresAt > now) return Promise.resolve(availableSkillsCache.value);
    if (availableSkillsRequest?.scope === scope) return availableSkillsRequest.promise;
    const promise = readAvailableSkillsWithRetry()
        .then((value) => {
            if (availableSkillsRequest?.promise === promise) availableSkillsCache = { scope, value, expiresAt: Date.now() + 15_000 };
            return value;
        })
        .finally(() => {
            if (availableSkillsRequest?.promise === promise) availableSkillsRequest = null;
        });
    availableSkillsRequest = { scope, promise };
    return promise;
}

async function readAvailableSkillsWithRetry() {
    const retryDelays = [300, 900, 1800];
    for (let attempt = 0; ; attempt += 1) {
        try {
            return await http.get<{ skills: Skill[] }>("/skills/available");
        } catch (cause) {
            if (!(cause instanceof ApiError) || !cause.retryable || attempt >= retryDelays.length) throw cause;
            await new Promise<void>((resolve) => globalThis.setTimeout(resolve, retryDelays[attempt]));
        }
    }
}

function invalidateAvailableSkillsCache() {
    availableSkillsCache = null;
    availableSkillsRequest = null;
    if (typeof window !== "undefined") window.dispatchEvent(new Event(APP_EVENTS.skillsChanged));
}

export function createSkill(input: SkillMutationInput) {
    return http.post<{ skill: Skill }>("/skills", input).finally(invalidateAvailableSkillsCache);
}

export function installSkillUpload(input: InstallSkillUploadInput) {
    const form = new FormData();
    form.append("file", input.file);
    if (input.sourceType) form.append("sourceType", input.sourceType);
    if (input.name) form.append("name", input.name);
    if (input.description) form.append("description", input.description);
    if (input.tag) form.append("tag", input.tag);
    return http.post<{ skill: Skill }>("/skills/install", form).finally(invalidateAvailableSkillsCache);
}

export function listSkillFiles(id: string) {
    return http.get<{ files: SkillPackageFile[] }>(`/skills/${encodeURIComponent(id)}/files`);
}

export type InstallGitHubSkillInput = { url: string; ref?: string; subdir?: string; tag: string };

// 后端最多依次发出三次 GitHub 请求，每次允许 30 秒。
const githubSkillRequestTimeout = 100_000;

export function installGitHubSkill(input: InstallGitHubSkillInput) {
    return http.post<{ skill: Skill }>("/skills/install/github", input, { timeout: githubSkillRequestTimeout }).finally(invalidateAvailableSkillsCache);
}

export function syncSkill(id: string) {
    return http.post<{ skill: Skill }>(`/skills/${encodeURIComponent(id)}/sync`, undefined, { timeout: githubSkillRequestTimeout }).finally(invalidateAvailableSkillsCache);
}

export function getSkillFile(id: string, path: string) {
    return http.get<{ file: SkillPackageFileContent }>(`/skills/${encodeURIComponent(id)}/file`, { params: { path } });
}

export function getSkillBundle(id: string) {
    return http.get<{ bundle: SkillPackageBundle }>(`/skills/${encodeURIComponent(id)}/bundle`);
}

export function searchSkillFiles(id: string, query: string) {
    return http.get<{ results: SkillFileSearchResult[] }>(`/skills/${encodeURIComponent(id)}/search`, { params: { q: query } });
}

function skillFileRawPath(id: string) {
    return `/skills/${encodeURIComponent(id)}/file/raw`;
}

export async function getSkillFileBlob(id: string, path: string, expectedScope: ReturnType<typeof captureUserScope>) {
    const response = await http.raw<Blob>({
        method: "get",
        url: skillFileRawPath(id),
        params: { path },
        responseType: "blob",
        expectedScope,
    });
    return response.data;
}

export function skillFileRawURL(id: string, path: string) {
    const base = String(apiBaseURL).replace(/\/$/, "");
    return `${base}${skillFileRawPath(id)}?path=${encodeURIComponent(path)}`;
}

export function updateSkill(id: string, input: SkillMutationInput) {
    return http.put<{ skill: Skill }>(`/skills/${encodeURIComponent(id)}`, input).finally(invalidateAvailableSkillsCache);
}

export function deleteSkill(id: string) {
    return http.delete<{ deleted: boolean }>(`/skills/${encodeURIComponent(id)}`).finally(invalidateAvailableSkillsCache);
}
