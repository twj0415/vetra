import { mockNativeArtifactSave } from "./fixtures/native-artifact-save";
import { configureApiRuntime } from "./fixtures/browser-api-runtime";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { ownedResourceIdFromMediaRef } from "@/services/api/resources";
import { apiClient } from "@/services/api/request";
import { downloadOwnedOrBrowserMedia, supportsNativeOwnedMediaSave, reportOwnedMediaSave, saveOwnedOrBrowserBlob, saveOwnedOrBrowserVideoBlob } from "@/services/desktop-media-save";
import { sanitizeDownloadFileName } from "@/lib/canvas/canvas-media-download";
import { getActiveUserScope, setActiveUserScope } from "@/lib/user-scope";
import { captureUserScope, UserScopeAbandonedError } from "@/lib/user-scope-guard";
import { desktopRuntimeSession } from "@/services/desktop/runtime-session";
import { allocateDesktopTestEpochs } from "./fixtures/desktop-test-epoch";

const originalWindow = globalThis.window;
const originalFetch = globalThis.fetch;
const originalAdapter = apiClient.defaults.adapter;
const originalScope = getActiveUserScope();

let cleanup: (() => void) | undefined;
afterEach(() => {
    cleanup?.();
    cleanup = undefined;
    desktopRuntimeSession.invalidate();
    globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
    apiClient.defaults.adapter = originalAdapter;
    setActiveUserScope(originalScope);
    configureApiRuntime("/api", "");
});

describe("native media save", () => {
    test("extracts owned resource IDs and rejects arbitrary remote URLs", () => {
        configureApiRuntime("http://127.0.0.1:43123/api", "token");
        expect(ownedResourceIdFromMediaRef("resource:abc123")).toBe("abc123");
        expect(ownedResourceIdFromMediaRef(undefined, "http://127.0.0.1:43123/api/resources/abc123/file")).toBe("abc123");
        expect(ownedResourceIdFromMediaRef(undefined, "/api/resources/abc123/file")).toBe("abc123");
        expect(ownedResourceIdFromMediaRef(undefined, "https://cdn.example.com/api/resources/abc123/file")).toBe("");
        expect(ownedResourceIdFromMediaRef(undefined, "data:video/mp4;base64,AAAA")).toBe("");
        expect(ownedResourceIdFromMediaRef(undefined, "blob:http://127.0.0.1:3000/abc")).toBe("");
    });

    test("sanitizes download file names", () => {
        expect(sanitizeDownloadFileName("../evil:name?.mp4")).toBe("evil_name.mp4");
        expect(sanitizeDownloadFileName("镜头 01.MP4")).toBe("镜头 01.mp4");
    });

    test("browser path keeps saveAs and uses the browser download adapter", () => {
        Object.assign(globalThis, { window: { location: { protocol: "http:" } } });
        expect(supportsNativeOwnedMediaSave()).toBe(false);
        const nodeEditor = readFileSync(resolve(import.meta.dir, "../src/pages/canvas/use-canvas-node-editor.ts"), "utf8");
        const assets = readFileSync(resolve(import.meta.dir, "../src/pages/assets/index.tsx"), "utf8");
        const projectAssets = readFileSync(resolve(import.meta.dir, "../src/pages/projects/detail/assets.tsx"), "utf8");
        expect(nodeEditor).toContain("downloadOwnedOrBrowserMedia");
        expect(nodeEditor).not.toContain("saveAs(");
        expect(assets).toContain("downloadOwnedOrBrowserMedia");
        expect(projectAssets).toContain("downloadOwnedOrBrowserMedia");
        const helper = readFileSync(resolve(import.meta.dir, "../src/services/desktop-media-save.ts"), "utf8");
        expect(helper).toContain("saveAs(browserUrl, fileName)");
        expect(readFileSync(resolve(import.meta.dir, "../src/lib/canvas/canvas-export.ts"), "utf8")).toContain("saveOwnedOrBrowserBlob");
        expect(readFileSync(resolve(import.meta.dir, "../src/pages/assets/asset-transfer.ts"), "utf8")).toContain("saveOwnedOrBrowserBlob");
        const timeline = readFileSync(resolve(import.meta.dir, "../src/components/canvas/canvas-timeline-dialog.tsx"), "utf8");
        expect(timeline).toContain("saveOwnedOrBrowserVideoBlob");
        const handleExport = timeline.slice(timeline.indexOf("const handleExport ="), timeline.indexOf("const handleCreateAssembledNode ="));
        expect(handleExport.indexOf("captureUserScope()")).toBeLessThan(handleExport.indexOf("await runExport()"));
        expect(handleExport.indexOf("setFinalizingExport(true)")).toBeLessThan(handleExport.indexOf("await saveOwnedOrBrowserVideoBlob"));
        expect(handleExport).toContain('if (saved === "saved") message.success');
        expect(timeline).toContain("disabled={finalizingExport}");
        const saveGo = readFileSync(resolve(import.meta.dir, "../../backend/internal/bootstrap/owned_media_save.go"), "utf8");
        expect(saveGo).toContain("os.Rename(tmpPath, dest)");
        expect(saveGo).not.toContain(".vetra-old");
        const artifactsGo = readFileSync(resolve(import.meta.dir, "../../backend/internal/bootstrap/export_artifacts.go"), "utf8");
        expect(artifactsGo).toContain("const maxExportArtifactBytes = 1 << 30");
    });

    test("subtitle export saves UTF-8 SRT through the native artifact binding and reports cancel/error correctly", async () => {
        const subtitle = readFileSync(resolve(import.meta.dir, "../src/components/canvas/canvas-subtitle-dialog.tsx"), "utf8");
        const exportSrt = subtitle.slice(subtitle.indexOf("const exportSrt ="), subtitle.indexOf("const runAiHighlight ="));
        expect(exportSrt).toContain("reportOwnedMediaSave(message, saveOwnedOrBrowserBlob(");
        expect(exportSrt).not.toContain("saveAs(");
        const content = "1\n00:00:00,000 --> 00:00:01,500\n你好，字幕。\n";
        const calls: Array<[string, string]> = [];
        let outcome = "saved";
        cleanup = mockNativeArtifactSave((name, bytes) => {
            calls.push([name, new TextDecoder().decode(bytes)]);
            if (outcome === "disk_full") throw outcome;
            return outcome;
        });
        const messages: string[] = [];
        const message = { success: (text: string) => messages.push(text), error: (text: string) => messages.push(text) };
        const save = () => reportOwnedMediaSave(message, saveOwnedOrBrowserBlob("片段.srt", new Blob([content], { type: "text/plain;charset=utf-8" })));
        await save();
        expect(calls[0]?.[0]).toBe("片段.srt");
        expect(calls[0]![1]).toBe(content);
        expect(messages).toEqual(["已保存到所选位置"]);
        messages.length = 0;
        outcome = "cancelled";
        await save();
        expect(messages).toEqual([]);
        outcome = "disk_full";
        await save();
        expect(messages).toEqual(["所选磁盘空间不足"]);
    });
});

function nativeVideoSave(save: (name: string, id: string) => Promise<boolean> = async () => true) {
    setActiveUserScope("native-video-export-owner");
    Object.assign(globalThis, { window: {
        location: new URL("http://tauri.localhost/"),
        __TAURI__: { core: { invoke: async (command: string, args: { fileName: string; resourceId: string }) => {
            if (command !== "save_owned_media") throw new Error("Unexpected native command");
            try { return await save(args.fileName, args.resourceId) ? "saved" : "cancelled"; }
            catch { throw "export_write_failed"; }
        } } },
    } });
    desktopRuntimeSession.install({ epoch: allocateDesktopTestEpochs(), workspaceId: "fixture", baseURL: "http://127.0.0.1:43945/api", launchToken: "1".repeat(64), uiBootstrapToken: "2".repeat(64) });
    globalThis.fetch = (async (input, init) => {
        const request = new Request(input, init);
        const adapter = apiClient.defaults.adapter;
        if (typeof adapter !== "function") throw new Error("Missing test upload adapter");
        const body = await request.blob();
        const contentType = body.type || request.headers.get("Content-Type") || "";
        const data = contentType.startsWith("multipart/form-data") ? await new Response(body, { headers: { "Content-Type": body.type || contentType } }).formData()
            : contentType.startsWith("application/json") ? await body.text() : body;
        const response = await adapter({ url: new URL(request.url).pathname.slice(4), data, headers: request.headers } as never);
        return Response.json(response.data);
    }) as typeof fetch;
    return captureUserScope();
}

describe("native video export resource save", () => {
    test("Tauri refuses an external-only download and preserves the timeline's owned resource", async () => {
        const baseURL = "http://127.0.0.1:43945/api";
        const epoch = allocateDesktopTestEpochs();
        const invokes: Array<[string, unknown]> = [];
        const requests: string[] = [];
        Object.assign(globalThis, { window: {
            location: new URL("http://tauri.localhost/"),
            __TAURI__: { core: { invoke: async (command: string, args: unknown) => {
                invokes.push([command, args]);
                return "saved";
            } } },
        } });
        desktopRuntimeSession.install({ epoch, workspaceId: "fixture", baseURL, launchToken: "1".repeat(64), uiBootstrapToken: "2".repeat(64) });
        try {
            globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
                const request = input instanceof Request ? input : new Request(input, init);
                requests.push(request.url);
                expect(request.method).toBe("POST");
                expect(request.headers.get("X-Idempotency-Key")).toMatch(/^video-export:/);
                return Response.json({ code: 0, data: { resource: { id: "owned-export", status: "ready" } } });
            }) as typeof fetch;
            await expect(downloadOwnedOrBrowserMedia({ fileName: "clip.mp4", browserUrl: "https://cdn.example.com/clip.mp4" })).rejects.toThrow("没有可导出的本机文件");
            expect(requests).toEqual([]);
            expect(invokes).toEqual([]);
            expect(await saveOwnedOrBrowserVideoBlob("clip.mp4", new Blob(["video"], { type: "video/mp4" }), captureUserScope())).toBe("saved");
            expect(requests).toEqual([`${baseURL}/resources`]);
            expect(invokes).toEqual([["save_owned_media", { epoch, fileName: "clip.mp4", resourceId: "owned-export" }]]);
        } finally {
            desktopRuntimeSession.invalidate();
        }
    });

    test("33 MiB uploads real multipart Blob and saves the returned owned resource", async () => {
        const saved: Array<[string, string]> = [];
        const expected = nativeVideoSave(async (name, id) => { saved.push([name, id]); return true; });
        const blob = new Blob([new Uint8Array(33 * 1024 * 1024)], { type: "video/mp4" });
        const requests: string[] = [];
        apiClient.defaults.adapter = async (config) => {
            requests.push(config.url!);
            expect(config.url).toBe("/resources");
            expect(config.data).toBeInstanceOf(FormData);
            expect(config.data.get("kind")).toBe("video");
            const file = config.data.get("file") as File;
            expect(file.size).toBe(blob.size);
            expect(file.type).toBe("video/mp4");
            expect(file.name).toBe("clip_name.mp4");
            expect(config.headers.get("X-Idempotency-Key")).toMatch(/^video-export:/);
            return { data: { code: 0, data: { resource: { id: "owned-33", status: "ready" } } }, status: 200, statusText: "OK", headers: {}, config };
        };
        expect(await saveOwnedOrBrowserVideoBlob("../clip:name.mp4", blob, expected)).toBe("saved");
        expect(requests).toEqual(["/resources"]);
        expect(saved).toEqual([["clip_name.mp4", "owned-33"]]);
    });

    test("51 MiB uploads all binary chunks and completes before opening native save", async () => {
        const events: string[] = [];
        const expected = nativeVideoSave(async (_name, id) => { events.push("save:" + id); return true; });
        const blob = new Blob([new Uint8Array(51 * 1024 * 1024)], { type: "video/mp4" });
        const sizes: number[] = [];
        const chunkSize = 8 * 1024 * 1024;
        apiClient.defaults.adapter = async (config) => {
            events.push(config.url!);
            let data: object;
            if (config.url === "/resources/uploads") {
                expect(JSON.parse(config.data)).toMatchObject({ fileName: "long.mp4", kind: "video", size: blob.size });
                data = { uploadId: "export-session", chunkSize, chunkCount: 7 };
            } else if (config.url?.includes("/chunks/")) {
                expect(config.data).toBeInstanceOf(Blob);
                expect(config.headers.get("Content-Type")).toBe("application/octet-stream");
                sizes.push(config.data.size);
                data = { index: sizes.length - 1 };
            } else {
                expect(config.url).toBe("/resources/uploads/export-session/complete");
                expect(sizes.reduce((sum, n) => sum + n, 0)).toBe(blob.size);
                data = { resource: { id: "owned-51", status: "ready" } };
            }
            return { data: { code: 0, data }, status: 200, statusText: "OK", headers: {}, config };
        };
        expect(await saveOwnedOrBrowserVideoBlob("long.mp4", blob, expected)).toBe("saved");
        expect(sizes).toEqual([...Array(6).fill(chunkSize), 3 * 1024 * 1024]);
        expect(events).toEqual(["/resources/uploads", ...Array.from({ length: 7 }, (_, i) => `/resources/uploads/export-session/chunks/${i}`), "/resources/uploads/export-session/complete", "save:owned-51"]);
    });

    test("native save cancellation stays silent", async () => {
        const expected = nativeVideoSave(async () => false);
        apiClient.defaults.adapter = async (config) => ({ data: { code: 0, data: { resource: { id: "cancelled-video" } } }, status: 200, statusText: "OK", headers: {}, config });
        const messages: string[] = [];
        const result = saveOwnedOrBrowserVideoBlob("clip.mp4", new Blob(["video"]), expected);
        expect(await result).toBe("cancelled");
        await reportOwnedMediaSave({ success: (text) => messages.push(text), error: (text) => messages.push(text) }, result);
        expect(messages).toEqual([]);
    });

    test("upload failure does not open native save", async () => {
        let saves = 0;
        const expected = nativeVideoSave(async () => { saves++; return true; });
        apiClient.defaults.adapter = async () => { throw new Error("local disk full"); };
        await expect(saveOwnedOrBrowserVideoBlob("clip.mp4", new Blob(["video"]), expected)).rejects.toThrow("local disk full");
        expect(saves).toBe(0);
    });

    test("native write failure propagates instead of reporting saved", async () => {
        const expected = nativeVideoSave(async () => { throw new Error("cannot write selected path"); });
        apiClient.defaults.adapter = async (config) => ({ data: { code: 0, data: { resource: { id: "write-error-video" } } }, status: 200, statusText: "OK", headers: {}, config });
        await expect(saveOwnedOrBrowserVideoBlob("clip.mp4", new Blob(["video"]), expected)).rejects.toThrow("无法写入所选位置");
    });

    test("scope changes while rendering prevent upload and save", async () => {
        const expected = nativeVideoSave();
        setActiveUserScope("different-owner");
        let requests = 0;
        apiClient.defaults.adapter = async () => { requests++; throw new Error("unexpected upload"); };
        await expect(saveOwnedOrBrowserVideoBlob("clip.mp4", new Blob(["video"]), expected)).rejects.toBeInstanceOf(UserScopeAbandonedError);
        expect(requests).toBe(0);
    });

    test("scope changes during upload prevent native save", async () => {
        let saves = 0;
        const expected = nativeVideoSave(async () => { saves++; return true; });
        apiClient.defaults.adapter = async (config) => {
            setActiveUserScope("different-owner");
            return { data: { code: 0, data: { resource: { id: "old-owner-video" } } }, status: 200, statusText: "OK", headers: {}, config };
        };
        await expect(saveOwnedOrBrowserVideoBlob("clip.mp4", new Blob(["video"]), expected)).rejects.toBeInstanceOf(UserScopeAbandonedError);
        expect(saves).toBe(0);
    });

    test("browser video export does not upload an owned resource", async () => {
        Object.assign(globalThis, { window: { location: { protocol: "http:" } } });
        let requests = 0;
        apiClient.defaults.adapter = async () => { requests++; throw new Error("unexpected upload"); };
        expect(await saveOwnedOrBrowserVideoBlob("clip.mp4", new Blob(["video"]), captureUserScope())).toBe("saved");
        expect(requests).toBe(0);
    });
});
