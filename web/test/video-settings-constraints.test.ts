import { expect, test } from "bun:test";
import { videoSettingsConstraints } from "../src/lib/video-settings-constraints";
import { buildVideoGenerationMetadata } from "../src/lib/canvas/canvas-project-generation";
import { resolveModelRequestConfig } from "../src/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";
import { h3AspectConfig, h3Models, h3StyleModels } from "./fixtures/h3-aspect-config";

for (const model of [...h3Models, ...h3StyleModels, "MiniMax-H3"]) {
    test(`${model}: native frame hints preserve saved ratio and reflect explicit roles`, () => {
        const config = h3AspectConfig(model);
        expect(resolveModelRequestConfig(config, config.model).interfaceType).toBe("minimax-video");
        for (const frames of [{ videoStartFrameNodeId: "frame" }, { videoEndFrameNodeId: "frame" }, { videoStartFrameNodeId: "frame", videoEndFrameNodeId: "last" }]) {
            const constraints = videoSettingsConstraints(config, { imageCount: 1 }, frames);
            expect(constraints.ratioLabel).toBe(frames.videoStartFrameNodeId ? "随首帧图片" : "随尾帧图片");
            expect(constraints.ratioHelp).toContain("视频比例由");
        }
        expect(videoSettingsConstraints(config, { imageCount: 1 })).toEqual({});
        expect(videoSettingsConstraints(config, {})).toEqual({});
        expect(videoSettingsConstraints(config, {}, { videoStartFrameNodeId: "disconnected" })).toEqual({});
        expect(config.size).toBe("9:16");
    });
}

test("selected protocol determines ratio hints independently of provider hostname", () => {
    for (const baseUrl of ["https://custom.example.com", "https://metaso.cn/api/minimax"]) {
        const config = h3AspectConfig("minimax-h3", baseUrl);
        expect(videoSettingsConstraints(config, { imageCount: 1 }, { videoStartFrameNodeId: "frame" }).ratioLabel).toBe("随首帧图片");
        config.channels[0].modelProfiles = config.channels[0].modelProfiles?.map(profile => ({ ...profile, protocol: "openai-videos" }));
        expect(videoSettingsConstraints(config, { imageCount: 1 }, { videoStartFrameNodeId: "frame" })).toEqual({});
    }
});

test("reference mode remains editable even when old frame selections remain saved", () => {
    for (const model of h3Models) {
        const config = h3AspectConfig(model);
        expect(videoSettingsConstraints(config, { imageCount: 1 }, { videoStartFrameNodeId: "frame", videoEditOperation: "reference_to_video" })).toEqual({});
    }
});

test("unresolved character cards do not lock the ratio before hydration", () => {
    for (const model of [...h3Models, ...h3StyleModels]) {
        const config = h3AspectConfig(model);
        const constraints = videoSettingsConstraints(config, { imageCount: 1, characterCount: 1 }, { videoStartFrameNodeId: "frame" });
        expect(constraints.ratioLabel).toBeUndefined();
        expect(constraints.ratioHelp).toContain("不能与指定的首尾帧同时使用");
        expect(videoSettingsConstraints(config, { characterCount: 1 }).ratioHelp).toContain("普通参考生成使用所选比例");
    }
});

test("canvas metadata keeps explicit native frame roles and reference operation", () => {
    const config = h3AspectConfig("minimax-h3");
    const image = { id: "frame", name: "frame.png", type: "image/png", dataUrl: "data:image/png;base64,dGVzdA==" };
    for (const operation of ["image_to_video", "reference_to_video"] as const) {
        const node = { id: "node", type: CanvasNodeType.Video, metadata: { videoStartFrameNodeId: "frame", videoEditOperation: operation } } as CanvasNodeData;
        const metadata = buildVideoGenerationMetadata(node, { referenceImages: [image], referenceVideos: [], referenceAudios: [] }, config);
        expect(metadata.videoStartFrameNodeId).toBe("frame");
        expect(metadata.videoEditOperation).toBe(operation);
        expect(Boolean(videoSettingsConstraints(config, { imageCount: 1 }, node.metadata).ratioLabel)).toBe(operation === "image_to_video");
    }
});

test("Seedance keeps its existing frame and editing constraints", () => {
    const config = { ...h3AspectConfig(), model: "seedance-2.5" };
    expect(videoSettingsConstraints(config, { imageCount: 1 }).ratioLabel).toBe("随首帧");
    expect(videoSettingsConstraints(config, { videoCount: 1 }, { videoEditOperation: "inpaint" })).toEqual({ ratioLabel: "随原视频", durationLocked: true });
});
