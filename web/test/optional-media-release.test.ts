import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const videoMerge = readFileSync(new URL("../src/lib/canvas/canvas-video-merge.ts", import.meta.url), "utf8");
const faceDetection = readFileSync(new URL("../src/lib/canvas/canvas-face-detection.ts", import.meta.url), "utf8");
const workspaceFixture = readFileSync(new URL("../../desktop/build-workspace-fixture.ps1", import.meta.url), "utf8");

test("the slim workspace fixture preserves clear optional-media degradation", () => {
    expect(videoMerge).toContain("精简版未包含 FFmpeg");
    expect(faceDetection).toContain("精简版未包含自动人脸识别");
    expect(workspaceFixture).toContain("$env:VETRA_FULL_MEDIA_RESOURCES = if ($MediaAcceptance) { '1' } else { '0' }");
});
