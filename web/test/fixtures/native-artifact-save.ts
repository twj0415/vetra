import { desktopRuntimeSession } from "@/services/desktop/runtime-session";
import { allocateDesktopTestEpochs } from "./desktop-test-epoch";

export function mockNativeArtifactSave(save: (fileName: string, bytes: Uint8Array) => string | Promise<string>) {
    const oldWindow = globalThis.window;
    const oldFetch = globalThis.fetch;
    let bytes: Uint8Array;
    globalThis.fetch = (async (input, init) => {
        const request = new Request(input, init);
        if (request.method === "POST" && new URL(request.url).pathname === "/api/desktop/export-artifacts") {
            bytes = new Uint8Array(await request.arrayBuffer());
            return Response.json({ code: 0, data: { artifactId: "a".repeat(32) } });
        }
        if (request.method === "DELETE") return Response.json({ code: 0 });
        return oldFetch(input, init);
    }) as typeof fetch;
    Object.assign(globalThis, { window: {
        location: new URL("http://tauri.localhost/"),
        __TAURI__: { core: { invoke: async (command: string, args: { fileName: string }) => {
            if (command !== "save_staged_artifact" || !bytes) throw new Error("Missing staged bytes");
            return save(args.fileName, bytes);
        } } },
    } });
    desktopRuntimeSession.install({ epoch: allocateDesktopTestEpochs(), workspaceId: "fixture", baseURL: "http://127.0.0.1:43945/api", launchToken: "1".repeat(64), uiBootstrapToken: "2".repeat(64) });
    return () => {
        desktopRuntimeSession.invalidate();
        globalThis.window = oldWindow;
        globalThis.fetch = oldFetch;
    };
}
