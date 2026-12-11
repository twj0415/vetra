import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server.node";

import { CanvasModeMenu, createCanvasModeDockCommand } from "@/components/canvas/canvas-toolbar";

describe("canvas command bar", () => {
    test("renders one current-tool trigger instead of the split black/white switch", () => {
        const command = createCanvasModeDockCommand("move", true, () => {});

        expect(command.kind).toBe("command");
        expect(command.id).toBe("tool-canvas-mode-trigger");
        expect(command.label).toBe("抓手工具");
        expect(command.active).toBe(true);
        expect(command.selected).toBeUndefined();
        expect(command.expands).toBe(true);
    });

    test("does not force a selected color when its menu is closed", () => {
        const command = createCanvasModeDockCommand("box-select", false, () => {});

        expect(command.active).toBe(false);
        expect(command.selected).toBeUndefined();
    });

    test("renders the move/grab menu with active state and shortcuts", () => {
        const html = renderToStaticMarkup(
            <CanvasModeMenu canvasTool="move" x={120} onSelect={() => {}} />,
        );

        expect(html).toContain('role="menu"');
        expect(html).toContain("移动");
        expect(html).toContain("抓手工具");
        expect(html).toContain(">V<");
        expect(html).toContain(">H<");
        expect(html).toContain('aria-checked="true"');
        expect(html).toContain("canvas-mode-menu");
    });
});
