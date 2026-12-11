import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");

describe("local skill entrypoints", () => {
    test("loads local skills in canvas and refreshes after library changes", () => {
        const source = readFileSync(resolve(root, "src/pages/canvas/use-canvas-project-lifecycle.ts"), "utf8");
        const effect = source.slice(source.indexOf("        let generation = 0;"), source.indexOf("    useEffect(() => subscribeCanvasRefresh"));
        expect(effect).toContain("listAvailableSkills()");
        expect(effect).toContain("window.addEventListener(APP_EVENTS.skillsChanged, loadSkills)");
        expect(effect).not.toContain("if (localMode)");
    });
    test("offers manual GitHub installation without automatic updates", () => {
        const source = readFileSync(resolve(root, "src/pages/skills/skill-install-modal.tsx"), "utf8");
        expect(source).not.toContain("is_public");
        expect(source).toContain("installGitHubSkill");
        expect(source).not.toContain("autoUpdate");
    });

    test("offers manual update for GitHub skills", () => {
        const source = readFileSync(resolve(root, "src/pages/skills/skill-detail-drawer.tsx"), "utf8");
        expect(source).toContain("onUpdate");
        expect(source).toContain('sourceType === "github"');
        expect(source).not.toContain("autoUpdate");
    });
});
