import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const component = readFileSync(new URL("../src/components/canvas/canvas-workspace-overlays.tsx", import.meta.url), "utf8");

test("connection menu reuses the compact create menu with the supported node set", () => {
    expect(component).toContain('<CanvasCreateMenu commands={commands} layout="list"');
    expect(component).toContain('title={title}');
    expect(component).toContain('"添加上游引用"');
    expect(component).toContain('"从此节点继续"');
    const commands = component.match(/command\("[^"]+"/g) || [];
    expect(commands).toHaveLength(4);
    for (const id of ["text", "image", "video", "audio"]) {
        expect(commands).toContain(`command("${id}"`);
    }
});

test("add-node submenu exposes the LibTV-style compact list layout", () => {
    const menu = readFileSync(new URL("../src/components/canvas/canvas-create-menu.tsx", import.meta.url), "utf8");
    const context = readFileSync(new URL("../src/components/canvas/canvas-context-menu.tsx", import.meta.url), "utf8");
    const styles = readFileSync(new URL("../src/styles/globals.css", import.meta.url), "utf8");
    expect(menu).toContain('variant === "node" ? "grid-cols-4"');
    expect(menu).toContain("size-6 shrink-0");
    expect(context).toContain('w-[232px]');
    expect(context).toContain('layout="list"');
    expect(styles).toContain("--canvas-create-node-height: var(--space-16)");
});

test("connection menu keeps keyboard dismissal and delegates disabled states", () => {
    expect(component).toContain('event.key !== "Escape"');
    expect(component).toContain("getDisabledReason(CanvasNodeType.Text)");
});
