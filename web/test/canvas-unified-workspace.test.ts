import { expect, test } from "bun:test";
import { resolveAddNodeMenuCommands, type AddNodeMenuContext } from "../src/lib/canvas/tool-registry";

const context: AddNodeMenuContext = {
    workspaceMode: "professional",
    isProjectLinked: false,
    handlers: {} as AddNodeMenuContext["handlers"],
};

test("unified workspace offers drawing and production commands", () => {
    const ids = resolveAddNodeMenuCommands(context).map(command => command.id);
    expect(ids).not.toContain("director");
    for (const id of ["text", "image", "drawing", "video", "audio", "batch-table", "workflow", "folder"]) {
        expect(ids).toContain(id);
    }
});

test("unified workspace preserves project context and interface complexity", () => {
    const linked = resolveAddNodeMenuCommands({ ...context, isProjectLinked: true }).map(command => command.id);
    expect(linked).toContain("project-character");
    expect(linked).not.toContain("style");
    const simple = resolveAddNodeMenuCommands({ ...context, workspaceMode: "simple" }).map(command => command.id);
    expect(simple).toContain("image");
    expect(simple).toContain("drawing");
    expect(simple).not.toContain("director");
    expect(simple).not.toContain("workflow");
});

test("unified workspace keeps unreleased creation commands disabled", () => {
    const commands = resolveAddNodeMenuCommands(context);
    for (const id of ["script", "media-conversion", "frame"]) {
        expect(commands.find(command => command.id === id)?.disabledReason).toBe("正在开发");
    }
    expect(commands.find(command => command.id === "folder")?.disabledReason).toBeUndefined();
});
