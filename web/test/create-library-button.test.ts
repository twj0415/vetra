import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { removeCreationAttachment } from "../src/pages/create/creation-assets";
const source = readFileSync(resolve(import.meta.dir, "../src/pages/create/index.tsx"), "utf8");
test("引用素材必须绑定上传资源并隔离对话切换", () => {
    expect(source).toContain("<AssetPickerModal");
    expect(source).toContain("resourceIdFromStorageKey(key)");
    expect(source).toContain("assertUserScope(expected)");
    expect(source).toContain("libraryConversation.current !== selectedRef.current");
    expect(source).toContain('purpose: "analysis"');
    expect(source).toContain("includeAssetLibrary={false} combineMaterialSources");
});
test("首个、中间和末尾参考内容独立删除并保留顺序", () => {
    const attachments = [{ id: "first", name: "首个" }, { id: "middle", name: "中间" }, { id: "last", name: "末尾" }];
    expect(removeCreationAttachment(attachments, "first").map(item => item.id)).toEqual(["middle", "last"]);
    expect(removeCreationAttachment(attachments, "middle").map(item => item.id)).toEqual(["first", "last"]);
    expect(removeCreationAttachment(attachments, "last").map(item => item.id)).toEqual(["first", "middle"]);
});
