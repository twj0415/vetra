import { expect, test } from "bun:test";
import { creationChatReferences, creationMessageParts, creationReferenceAttachment, displayCreationChatText, displayCreationMessageText, removeCreationChatReference, validateCreationChatMentions } from "../src/pages/create/creation-chat-references";
import type { AssistantAttachment, AssistantSkillSelection } from "../src/services/api/agent-assistant";
import type { Skill } from "../src/services/api/skills";
import { buildAssetMentionReferences, canvasResourceMentionToken } from "../src/lib/canvas/canvas-resource-references";
import type { Asset } from "../src/stores/use-asset-store";

const attachment: AssistantAttachment = { resourceId: "r1", assetId: "a1", kind: "image", name: "人物.png", mimeType: "image/png", bytes: 100, purpose: "analysis" };
const pin: AssistantSkillSelection = { skillId: "story", versionId: "v1", contentHash: "a".repeat(64), skillName: "故事创作", version: "1" };
const skill: Skill = { ...pin, skillName: "新版故事创作", versionId: "v2", version: "2", contentHash: "b".repeat(64), description: "写短剧", status: 1, sourceType: "markdown", fileCount: 1, totalBytes: 10, createdAt: "", updatedAt: "", tag: "creative", isOwner: true };

test("消息技能按正文位置显示，旧消息也在气泡内保留技能", () => {
    expect(creationMessageParts("1 @[skill:story] 这个技能干嘛的", [], [pin])).toEqual([
        { type: "text", text: "1 " }, { type: "skill", skill: pin }, { type: "text", text: " 这个技能干嘛的" },
    ]);
    expect(creationMessageParts("你好啊", [], [pin])).toEqual([
        { type: "skill", skill: pin }, { type: "text", text: " " }, { type: "text", text: "你好啊" },
    ]);
    expect(creationMessageParts("@[asset:a1] @[skill:story] 正文", [attachment], [pin])).toEqual([
        { type: "skill", skill: pin }, { type: "text", text: " 正文" },
    ]);
    expect(creationMessageParts("@[skill:missing] 正文", [])).toEqual([
        { type: "text", text: "@技能" }, { type: "text", text: " 正文" },
    ]);
});

test("创作引用固定资源与技能版本，刷新目录不改变选定版本", () => {
    const refs = creationChatReferences([attachment], [skill], [pin]);
    expect(canvasResourceMentionToken(refs[0])).toBe("@[asset:a1]");
    expect(refs[1].skill?.versionId).toBe("v1");
    expect(refs[1].skill?.contentHash).toBe(pin.contentHash);
    expect(displayCreationChatText("按 @[skill:story] 分析 @[asset:a1]", [attachment], [pin])).toBe("按 @故事创作 分析 @人物.png");
    expect(() => validateCreationChatMentions("@[skill:story] @[asset:a1]", [attachment], [pin])).not.toThrow();
    expect(() => validateCreationChatMentions("@[skill:missing]", [attachment], [pin])).toThrow("引用内容已失效");
});

test("同名素材使用不同身份，移除引用不会误删另一份素材", () => {
    const other = { ...attachment, assetId: "a2", resourceId: "r2" };
    const refs = creationChatReferences([attachment, other], []);
    expect(removeCreationChatReference("@[asset:a1] @[asset:a2]", refs[0])).toBe(" @[asset:a2]");
    expect(displayCreationChatText("@[attachment:r1]", [{ ...attachment, assetId: undefined }])).toBe("@人物.png");
});

test("素材库引用进入附件合同，未保存和不支持的素材拒绝发送", () => {
    const assets = [{ id: "a1", kind: "image", title: "人物", data: { storageKey: "resource:r1", dataUrl: "", mimeType: "image/png", bytes: 100 } }, { id: "doc", kind: "text", title: "剧本", data: { content: "resource:doc1" } }] as Asset[];
    const refs = buildAssetMentionReferences(assets);
    expect(creationReferenceAttachment(refs[0])).toMatchObject({ resourceId: "r1", assetId: "a1", kind: "image", purpose: "analysis", mimeType: "image/png", bytes: 100 });
    expect(creationReferenceAttachment(refs[1])).toMatchObject({ resourceId: "doc1", assetId: "doc", kind: "file" });
    expect(() => creationReferenceAttachment({ ...refs[0], storageKey: undefined })).toThrow("素材文件尚未保存");
    expect(() => creationReferenceAttachment({ ...refs[0], kind: "character" })).toThrow("请选择已保存");
    expect(creationReferenceAttachment({ ...refs[0], assetId: undefined, mentionToken: "@[attachment:r1]" })).toMatchObject({ resourceId: "r1", kind: "image" });
    const historyReference = creationChatReferences([{ ...attachment, assetId: undefined }], [])[0];
    expect(creationReferenceAttachment(historyReference)).toMatchObject({ resourceId: "r1", kind: "image", name: "人物.png" });
});

test("消息卡片替代附件引用，保留正文、技能和未匹配内容", () => {
    const file = { ...attachment, resourceId: "doc1", assetId: undefined, kind: "file" as const, name: "参考资料.txt" };
    expect(displayCreationMessageText("@[asset:a1] @[attachment:doc1] 在一起吃饭", [attachment, file])).toBe("在一起吃饭");
    expect(displayCreationMessageText("@[attachment:doc1]", [file])).toBe("");
    expect(displayCreationMessageText("@[asset:a1] @[skill:story] 先读正文\n保留第二行", [attachment], [pin])).toBe("@故事创作 先读正文\n保留第二行");
    expect(displayCreationMessageText("@[asset:missing] @陌生文件.txt 正文", [file])).toBe("@[asset:missing] @陌生文件.txt 正文");
    expect(displayCreationChatText("@[asset:a1] 在一起吃饭", [attachment])).toBe("@人物.png 在一起吃饭");
});

test("直接生成历史隐藏对应名称，普通邮箱与相近文件名保持原文", () => {
    const cat = { ...attachment, name: "猫" }, dog = { ...attachment, name: "狗", resourceId: "dog", assetId: "dog-asset" };
    expect(displayCreationMessageText("@猫 @狗 在一起吃饭", [cat, dog])).toBe("在一起吃饭");
    expect(displayCreationMessageText("参考 @人物.png", [attachment])).toBe("参考");
    expect(displayCreationMessageText("me@人物.png @人物.png2 @其他.png", [attachment])).toBe("me@人物.png @人物.png2 @其他.png");
    expect(displayCreationMessageText("  第一行\n\n第二行  ", [])).toBe("第一行\n\n第二行");
});
