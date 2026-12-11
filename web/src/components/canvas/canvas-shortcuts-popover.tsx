import { CANVAS_SHORTCUTS } from "@/lib/canvas/canvas-shortcuts";
import type { CanvasTheme } from "@/lib/canvas-theme";
import "./canvas-shortcuts-popover.css";

/** 左下视图控制条“?”弹出的快捷键帮助，左边与视图控制条对齐，向上展开。 */
export function CanvasShortcutsPopover({ theme }: { theme: CanvasTheme }) {
    const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
    return (
        <div
            role="dialog"
            aria-label="画布快捷键"
            className="canvas-shortcuts-popover pointer-events-auto"
            style={{ background: theme.spatial.elevated, borderColor: theme.toolbar.border, color: theme.node.text }}
            onWheel={(event) => event.stopPropagation()}
        >
            <div className="canvas-shortcuts-scroll" tabIndex={0} aria-label={`${CANVAS_SHORTCUTS.length} 个常用快捷键，向下滚动查看全部`}>
                {CANVAS_SHORTCUTS.map((shortcut) => (
                    <div className="canvas-shortcut-entry" key={shortcut.id}>
                        <span>{shortcut.title}</span>
                        <kbd>{shortcut.keys.map((keys) => keys.map((key) => key === "⌘" ? modifier : key).join(" + ")).join(" / ")}</kbd>
                    </div>
                ))}
            </div>
        </div>
    );
}
