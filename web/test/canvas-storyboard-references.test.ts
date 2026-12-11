import { describe, expect, test } from "bun:test";

import { createCanvasNode, createStoryboardRow, expandStoryboardTextMentions } from "../src/lib/canvas/canvas-project-domain";
import type { CanvasResourceReference } from "../src/lib/canvas/canvas-resource-references";
import { findStoryboardAssetReferences } from "../src/lib/canvas/canvas-storyboard-materializer";
import { CanvasNodeType } from "../src/types/canvas";

describe("expandStoryboardTextMentions", () => {
    test("展开引用控件保存的 canonical node token", () => {
        const references: CanvasResourceReference[] = [{
            id: "script-node",
            nodeId: "script-node",
            kind: "text",
            label: "文本1",
            title: "完整剧本",
            text: "第一场：主角推开仓库大门。",
            active: true,
        }];

        expect(expandStoryboardTextMentions("@[node:script-node] 拆成 8 个镜头", references)).toBe(
            "【作品设定：完整剧本】\n第一场：主角推开仓库大门。 拆成 8 个镜头",
        );
    });
});

test("根据参考图找到绑定及生成连线对应的镜头", () => {
    const position = { x: 0, y: 0 };
    const asset = { ...createCanvasNode(CanvasNodeType.Image, position), id: "character-image" };
    const script = { ...createCanvasNode(CanvasNodeType.Script, position, { storyboard: {
        visibleColumns: [], referenceNodeIds: [], rows: [
            createStoryboardRow(1, { id: "bound", assetBindings: [{ nodeId: asset.id, role: "character", priority: 100 }] }),
            createStoryboardRow(2, { id: "wired", videoNodeId: "video" }),
            createStoryboardRow(3, { id: "other" }),
        ],
    } }), id: "storyboard" };
    const matches = findStoryboardAssetReferences(asset.id, [asset, script], [
        { id: "edge", fromNodeId: asset.id, toNodeId: "video", relation: "storyboard-asset-reference", storyboardRowId: "wired" },
    ]);
    expect(matches.map(({ nodeId, rowId, shotNumber }) => ({ nodeId, rowId, shotNumber }))).toEqual([
        { nodeId: script.id, rowId: "bound", shotNumber: 1 },
        { nodeId: script.id, rowId: "wired", shotNumber: 2 },
    ]);
});
