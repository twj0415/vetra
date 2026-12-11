import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "bun:test";

describe("vetra canvas top bar", () => {
    test("maps the local project placeholder to the workspace label", () => {
        const source = readFileSync(resolve(import.meta.dir, "../src/pages/canvas/project.tsx"), "utf8");
        expect(source).toContain("const workspaceTitle = workspaceProject?.title && workspaceProject.title !== DEFAULT_NAMES.project ? workspaceProject.title : DEFAULT_NAMES.workspace;");
        expect(source).toContain("title={workspaceTitle}");
        expect(source).toContain("canvasTitle={workspaceTitle}");
    });
});
