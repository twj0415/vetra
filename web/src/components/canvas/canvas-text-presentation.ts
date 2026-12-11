import type { CSSProperties } from "react";
import type { CanvasTheme } from "@/lib/canvas-theme";

export const canvasTextContainerClass = "flex h-full w-full flex-col overflow-hidden pt-10";
export const canvasTextEditorClass = "thin-scrollbar m-0 block h-full w-full resize-none appearance-none overflow-y-auto whitespace-pre-wrap break-words border-none bg-transparent px-4 pb-4 pt-0 font-mono outline-none select-text";
export const canvasTextViewClass = "thin-scrollbar block h-full w-full select-text overflow-y-auto whitespace-pre-wrap break-words bg-transparent px-4 pb-4 pt-0 font-mono";

export function canvasTextStyle(theme: CanvasTheme, fontSize = 14): CSSProperties {
    return { fontSize: `${fontSize}px`, lineHeight: `${Math.round(fontSize * 1.65)}px`, color: theme.node.text, boxSizing: "border-box" };
}
