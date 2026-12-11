import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const repoRoot = resolve(import.meta.dir, "../..");
const exportScript = join(repoRoot, "scripts/public-release-export.sh");
const auditScript = join(repoRoot, "scripts/public-release-audit.sh");
const workspaces: string[] = [];

function temporaryDirectory(prefix: string) {
    const directory = mkdtempSync(join(tmpdir(), prefix));
    workspaces.push(directory);
    return directory;
}

function fixtureFile(root: string, relativePath: string, contents = "fixture") {
    const target = join(root, relativePath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, contents);
}

afterEach(() => {
    while (workspaces.length > 0) {
        rmSync(workspaces.pop()!, { recursive: true, force: true });
    }
});

describe("public release boundary", () => {
    test("exports source while excluding private state and generated artifacts", () => {
        const source = temporaryDirectory("vetra-public-source-");
        const destinationParent = temporaryDirectory("vetra-public-destination-");
        const destination = join(destinationParent, "snapshot");

        fixtureFile(source, "README.md", "# vetra\n");
        fixtureFile(source, "LICENSE", "MIT\n");
        fixtureFile(source, "NOTICE", "Third-party notices\n");
        fixtureFile(source, "backend/go.mod", "module example.invalid/vetra/backend\n");
        fixtureFile(source, "web/package.json", '{"name":"vetra"}\n');
        fixtureFile(source, "web/src/main.tsx", "export {};\n");
        fixtureFile(source, "website/dist/index.html", "generated");
        fixtureFile(source, "dist/setup.exe", "generated");
        fixtureFile(source, "libtv/reference.js", "local reference");
        fixtureFile(source, "output/screenshot.png");
        fixtureFile(source, ".claude/settings.local.json");
        fixtureFile(source, "build/depth-runtime/probe.exe");
        fixtureFile(source, "web/test/.local-workspace-stale-fixture/store.ts");
        fixtureFile(source, "web/test/.timeline-persist-http-fixture/store.ts");
        fixtureFile(source, "web/package.json.md5");
        fixtureFile(source, "web/tsconfig.tsbuildinfo");
        fixtureFile(source, "web/scripts/local-workspace-network-check.mjs", "export {};\n");
        fixtureFile(source, "web/scripts/tauri-workspace-smoke.mjs", "export {};\n");
        fixtureFile(source, "backup/.settings-key");
        fixtureFile(source, "backup/agent_host_token");
        fixtureFile(source, "backup/agent_owner_token");
        fixtureFile(source, "web/scripts/private-audit.mjs", "export {};\n");
        fixtureFile(source, ".git/config");
        fixtureFile(source, "example/.git", "gitdir: ../.git/worktrees/example\n");
        fixtureFile(source, ".worktrees/private/HEAD");
        fixtureFile(source, ".playwright-mcp/profile/Cookies");
        fixtureFile(source, "web/.playwright/profile/Cookies");
        fixtureFile(source, "artifacts/report.json");
        fixtureFile(source, "test-evidence/result.png");
        fixtureFile(source, "data/vetra.db");
        fixtureFile(source, "backend/data/vetra.sqlite3");
        fixtureFile(source, "backend/server");
        fixtureFile(source, "backend/desktop");
        fixtureFile(source, "backend/cmd/desktop/frontend/dist/.gitkeep", "");
        fixtureFile(source, "backend/cmd/desktop/frontend/dist/index.html", "generated");
        fixtureFile(source, "backend/cmd/desktop/build/bin/vetra.app/Contents/MacOS/vetra");
        fixtureFile(source, "desktop/src-tauri/src/main.rs", "fn main() {}\n");
        fixtureFile(source, "desktop/src-tauri/target/release/vetra-desktop.exe");
        fixtureFile(source, "debug.log");
        fixtureFile(source, "release.dmg");
        fixtureFile(source, "plugin-packages/example.vetra-plugin");

        const result = spawnSync("sh", [exportScript, source, destination], { encoding: "utf8" });

        expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
        expect(existsSync(join(destination, "web/src/main.tsx"))).toBe(true);
        expect(existsSync(join(destination, "website/dist"))).toBe(false);
        for (const directory of ["dist", "libtv", "output", ".claude", "build"]) {
            expect(existsSync(join(destination, directory)), directory).toBe(false);
        }
        expect(existsSync(join(destination, "web/test/.local-workspace-stale-fixture"))).toBe(false);
        expect(existsSync(join(destination, "web/test/.timeline-persist-http-fixture"))).toBe(false);
        expect(existsSync(join(destination, "web/package.json.md5"))).toBe(false);
        expect(existsSync(join(destination, "web/tsconfig.tsbuildinfo"))).toBe(false);
        expect(existsSync(join(destination, "web/scripts/local-workspace-network-check.mjs"))).toBe(true);
        expect(existsSync(join(destination, "web/scripts/tauri-workspace-smoke.mjs"))).toBe(true);
        for (const name of [".settings-key", "agent_host_token", "agent_owner_token"]) {
            expect(existsSync(join(destination, "backup", name))).toBe(false);
        }
        expect(existsSync(join(destination, "web/scripts/private-audit.mjs"))).toBe(false);
        expect(existsSync(join(destination, ".git"))).toBe(false);
        expect(existsSync(join(destination, "example/.git"))).toBe(false);
        expect(existsSync(join(destination, ".worktrees"))).toBe(false);
        expect(existsSync(join(destination, ".playwright-mcp"))).toBe(false);
        expect(existsSync(join(destination, "web/.playwright"))).toBe(false);
        expect(existsSync(join(destination, "artifacts"))).toBe(false);
        expect(existsSync(join(destination, "test-evidence"))).toBe(false);
        expect(existsSync(join(destination, "data"))).toBe(false);
        expect(existsSync(join(destination, "backend/data"))).toBe(false);
        expect(existsSync(join(destination, "backend/server"))).toBe(false);
        expect(existsSync(join(destination, "backend/desktop"))).toBe(false);
        expect(existsSync(join(destination, "backend/cmd/desktop/build"))).toBe(false);
        expect(existsSync(join(destination, "backend/cmd/desktop"))).toBe(false);
        expect(existsSync(join(destination, "desktop/src-tauri/src/main.rs"))).toBe(true);
        expect(existsSync(join(destination, "desktop/src-tauri/target"))).toBe(false);
        expect(existsSync(join(destination, "backend/cmd/desktop/frontend/dist/index.html"))).toBe(false);
        expect(existsSync(join(destination, "debug.log"))).toBe(false);
        expect(existsSync(join(destination, "release.dmg"))).toBe(false);
        expect(existsSync(join(destination, "plugin-packages/example.vetra-plugin"))).toBe(false);
    });

    test("audit rejects a forbidden artifact and accepts the clean export", () => {
        const source = temporaryDirectory("vetra-public-audit-source-");
        const destinationParent = temporaryDirectory("vetra-public-audit-destination-");
        const destination = join(destinationParent, "snapshot");

        fixtureFile(source, "README.md", "# vetra\n");
        fixtureFile(source, "LICENSE", "MIT\n");
        fixtureFile(source, "NOTICE", "Third-party notices\n");
        fixtureFile(source, "backend/go.mod", "module example.invalid/vetra/backend\n");
        fixtureFile(source, "web/package.json", '{"name":"vetra"}\n');

        expect(spawnSync("sh", [exportScript, source, destination]).status).toBe(0);
        fixtureFile(destination, ".git/config", `[core]\n\trepositoryformatversion = 0\n\tworktree = ${destination}\n`);
        const clean = spawnSync("sh", [auditScript, destination], { encoding: "utf8" });
        expect(`${clean.stdout}${clean.stderr}`).toContain("public release audit passed");
        expect(clean.status).toBe(0);

        for (const file of ["data/private.db", "backup/.settings-key", "backup/agent_host_token", "backup/agent_owner_token"]) {
            fixtureFile(destination, file);
        }
        const rejected = spawnSync("sh", [auditScript, destination], { encoding: "utf8" });
        expect(rejected.error).toBeUndefined();
        expect(rejected.signal).toBeNull();
        expect(rejected.status).not.toBe(0);
        for (const file of ["data/private.db", "backup/.settings-key", "backup/agent_host_token", "backup/agent_owner_token"]) {
            expect(`${rejected.stdout}${rejected.stderr}`).toContain(file);
        }
    });

    test("export refuses to merge into an existing destination", () => {
        const source = temporaryDirectory("vetra-public-existing-source-");
        const destination = temporaryDirectory("vetra-public-existing-destination-");
        fixtureFile(source, "README.md", "# vetra\n");

        const result = spawnSync("sh", [exportScript, source, destination], { encoding: "utf8" });

        expect(result.error).toBeUndefined();
        expect(result.signal).toBeNull();
        expect(result.status).not.toBe(0);
        expect(`${result.stdout}${result.stderr}`).toContain("destination already exists");
    });
});
