import { mockNativeArtifactSave } from "./fixtures/native-artifact-save";
import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { downloadDiagnosticBundle } from "@/services/diagnostics/diagnostics-api";

let cleanup: (() => void) | undefined;
afterEach(() => { cleanup?.(); cleanup = undefined; });

test("the existing diagnostic URL passes its task and canvas to the modal", () => {
    const settings = readFileSync(new URL("../src/pages/settings/index.tsx", import.meta.url), "utf8");
    // section=diagnostics 的链接直接打开诊断弹窗；切到“问题诊断”页签时带 panel=0，只显示分区不弹窗。
    expect(settings).toContain('open={requestedSection === "diagnostics" && searchParams.get("panel") !== "0"}');
    expect(settings).toContain('taskId={searchParams.get("taskId") || undefined}');
    expect(settings).toContain('projectId={searchParams.get("projectId") || undefined}');
    expect(settings).toContain('onClose={() => selectSettingsTab("basic")}');
});

test("native diagnostic ZIP bytes reach the chosen-file binding and cancellation is preserved", async () => {
    const calls: Array<[string, Uint8Array]> = [];
    cleanup = mockNativeArtifactSave((name, bytes) => { calls.push([name, bytes]); return "cancelled"; });
    const data = new Uint8Array([80, 75, 3, 4, 0, 255]);
    const result = await downloadDiagnosticBundle({ blob: new Blob([data], { type: "application/zip" }), fileName: "vetra-diagnostics.zip", bundleId: "DIAG_TEST" });
    expect(result).toBe("cancelled");
    expect(calls.length).toBe(1);
    expect(calls[0][0]).toBe("vetra-diagnostics.zip");
    expect(calls[0][1]).toEqual(data);
});
