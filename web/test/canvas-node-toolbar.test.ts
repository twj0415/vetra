import { describe, expect, test } from "bun:test";

import { buildImageToolbarTools } from "@/components/canvas/canvas-image-toolbar-tools";
import { canvasReferenceImageDimensions, followsReferenceImageSize } from "@/lib/canvas/canvas-reference-image-size";
import { createImagePresetNode } from "@/lib/canvas/image-preset-tools";
import { resolveNodeToolbarPlacement, resolveToolbarTools, type ToolContext, type ToolbarHandlers } from "@/lib/canvas/tool-registry";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

function createNodeContext(node: CanvasNodeData): ToolContext {
    return {
        selectedCount: 0,
        selectedNodeTypes: new Set(),
        selectedVideoCount: 0,
        canvasTool: "move",
        workspaceMode: "professional",
        isProjectLinked: false,
        canUndo: false,
        canRedo: false,
        node,
        nodeMetadata: node.metadata,
        extractingVideoFrames: false,
        extractingAudio: false,
        trimmingVideo: false,
        mergingVideos: false,
        addPanelOpen: false,
        appearancePanelOpen: false,
        settingsPanelOpen: false,
        handlers: {} as ToolbarHandlers,
    };
}

describe("canvas node toolbar model", () => {
    test("opens the same subtitles action for uploaded audio and video", () => {
        for (const type of [CanvasNodeType.Audio, CanvasNodeType.Video]) {
            const node: CanvasNodeData = { id: "media", type, title: "素材", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { storageKey: "resource:media-fixture" } };
            const ctx = createNodeContext(node);
            const received: CanvasNodeData[] = [];
            ctx.handlers = { onNodeSubtitles: target => received.push(target) } as ToolbarHandlers;
            const action = resolveToolbarTools("node-hover", ctx, null).find(tool => tool.id === "subtitles");
            expect(action).toBeDefined();
            action?.run(ctx);
            expect(received).toEqual([node]);
        }
    });
    test("preserves empty, simple and busy video states", () => {
        const ctx = createNodeContext({ id: "video", type: CanvasNodeType.Video, title: "视频", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: {} });
        const emptyTools = resolveToolbarTools("node-hover", ctx, null);
        expect(emptyTools.some((tool) => tool.id === "extractAudio")).toBe(false);
        expect(emptyTools.some((tool) => tool.id === "uploadVideo")).toBe(false);
        ctx.nodeMetadata = { content: "video.mp4" };
        const uploadedTools = resolveToolbarTools("node-hover", ctx, null);
        expect(resolveNodeToolbarPlacement(uploadedTools.find((tool) => tool.id === "uploadVideo")!, ctx).group).toBe("more");
        ctx.extractingAudio = true;
        const audio = resolveToolbarTools("node-hover", ctx, null).find((tool) => tool.id === "extractAudio")!;
        expect(audio.disabled?.(ctx)).toBe(true);
        ctx.workspaceMode = "simple";
        expect(resolveToolbarTools("node-hover", ctx, null).some((tool) => tool.id === "extractAudio")).toBe(false);
    });

    test("image menu actions remain lazy and keep the original node", () => {
        const node: CanvasNodeData = { id: "image", type: CanvasNodeType.Image, title: "图片", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { content: "image.png", freeResize: true } };
        const received: CanvasNodeData[] = [];
        const tools = buildImageToolbarTools(node, { onCrop: (target: CanvasNodeData) => received.push(target) } as never);
        expect(received).toEqual([]);
        tools.find((tool) => tool.id === "crop")!.onClick();
        expect(received).toEqual([node]);
        expect(tools.find((tool) => tool.id === "resize")?.active).toBe(false);
    });

    test("role preset keeps its composition ratio until the user explicitly changes the size", () => {
        const source: CanvasNodeData = { id: "image", type: CanvasNodeType.Image, title: "角色", position: { x: 0, y: 0 }, width: 320, height: 400, metadata: { content: "image.png" } };
        const node = createImagePresetNode(source, "preset", "characterFourView");
        expect(node.height).toBe(180);
        expect(node.metadata?.prompt).toStartWith("@图片1");
        expect(canvasReferenceImageDimensions(node.id, [source, node], [])).toEqual({ width: 16, height: 9 });
        expect(followsReferenceImageSize(node.metadata, "1:1")).toBe(true);
        expect(followsReferenceImageSize({ ...node.metadata, imageSizeSource: "user" }, "1:1")).toBe(false);
    });

    test("keeps video primary actions compact and moves secondary processing into a menu", () => {
        const ctx = createNodeContext({ id: "video", type: CanvasNodeType.Video, title: "视频", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { content: "video.mp4" } });
        const tools = resolveToolbarTools("node-hover", ctx, null);
        const groups = new Map(tools.map((tool) => [tool.id, resolveNodeToolbarPlacement(tool, ctx).group]));

        expect([...groups].filter(([, group]) => group === "primary").map(([id]) => id)).toEqual(["trimRegenerate"]);
        expect([...groups].filter(([, group]) => group === "process").map(([id]) => id)).toEqual(["extractFrames", "extractAudio"]);
        expect(groups.get("download")).toBe("utility");
        expect(groups.get("subtitles")).toBe("more");
        expect(groups.has("timeline")).toBe(false);
        expect(groups.get("uploadVideo")).toBe("more");
        expect(groups.get("delete")).toBe("more");
        expect(groups.get("node-lock")).toBe("more");
    });


    test("uses the redesigned video terminology from the registry", () => {
        const ctx = createNodeContext({ id: "video", type: CanvasNodeType.Video, title: "视频", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { content: "video.mp4" } });
        const tools = new Map(resolveToolbarTools("node-hover", ctx, null).map((tool) => [tool.id, tool]));
        const displayLabel = (id: string) => {
            const value = tools.get(id)?.displayLabel;
            return typeof value === "function" ? value(ctx) : value;
        };

        expect(displayLabel("subtitles")).toBe("字幕");
        expect(displayLabel("timeline")).toBeUndefined();
        expect(displayLabel("extractFrames")).toBe("关键帧截取");
        expect(displayLabel("extractAudio")).toBe("音视频分离");
    });

    test("keeps the project timeline available on audio nodes", () => {
        const ctx = createNodeContext({ id: "audio", type: CanvasNodeType.Audio, title: "音频", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { storageKey: "resource:audio-fixture" } });
        const timeline = resolveToolbarTools("node-hover", ctx, null).find((tool) => tool.id === "timeline");
        expect(timeline?.displayLabel).toBe("进入剪辑");
        expect(resolveNodeToolbarPlacement(timeline!, ctx).group).toBe("primary");
    });

    test("image-only tools carry presentation metadata instead of relying on component ID lists", () => {
        const node: CanvasNodeData = { id: "image", type: CanvasNodeType.Image, title: "图片", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { content: "image.png" } };
        const tools = buildImageToolbarTools(node, {} as never);

        expect(tools.find((tool) => tool.id === "angle")?.group).toBe("viewpoint");
        expect(tools.find((tool) => tool.id === "maskEdit")?.group).toBe("primary");
        expect(tools.some((tool) => tool.id === "superResolve")).toBe(false);
        expect(tools.find((tool) => tool.id === "emotion")?.group).toBe("portrait");
        expect(tools.find((tool) => tool.id === "upscale")?.description).toContain("不是 AI 超分");
        expect(tools.find((tool) => tool.id === "crop")?.section).toBe("构图与尺寸");
        expect(tools.find((tool) => tool.id === "resize")?.active).toBe(true);
        expect(tools.find((tool) => tool.id === "copyPrompt")?.group).toBe("more");
    });
});
