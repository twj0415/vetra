import { expect, test } from "bun:test";
import { assistantPickerOptions, channelModelOptions, modelChannelLabel } from "@/lib/model-picker-options";
import { createModelChannel, defaultConfig, normalizeConfigSnapshot } from "@/stores/use-config-store";

function config() {
    return normalizeConfigSnapshot({ config: { ...defaultConfig, textModel: "a::chat-1", channels: [
        createModelChannel({ id: "a", name: "渠道 A", models: ["chat-1", "image-1"], modelProfiles: [
            { model: "chat-1", displayName: "同名模型", capability: "text", protocol: "chat-completion" },
            { model: "image-1", capability: "image", protocol: "openai-image" },
        ] }),
        createModelChannel({ id: "b", name: "渠道 B", models: ["chat-1"], modelProfiles: [
            { model: "chat-1", displayName: "同名模型", capability: "text", protocol: "chat-completion" },
        ] }),
        createModelChannel({ id: "off", name: "停用渠道", enabled: false, models: ["chat-1"] }),
    ] } }).config;
}

test("按渠道配置顺序分组，同名模型保留独立身份，失效和停用渠道不出现", () => {
    const groups = channelModelOptions(config(), ["b::chat-1", "a::chat-1", "a::chat-1", "off::chat-1", "gone::chat-1"]);
    expect(groups.map(group => group.key)).toEqual(["a", "b"]);
    expect(groups.flatMap(group => group.options.map(option => option.value))).toEqual(["a::chat-1", "b::chat-1"]);
    expect(groups[0]!.options[0]!.label).toBe("同名模型 · 渠道 A");
    expect(groups[0]!.options[0]!.searchLabel).toContain("chat-1");
    expect(groups[1]!.options[0]!.searchLabel).toContain("渠道 B");
    expect(modelChannelLabel(config(), "gone::chat-1")).toBe("");
});

test("助手目录仅显示可选对话模型，不提供默认项", () => {
    const current = config();
    const groups = assistantPickerOptions(current);
    expect(groups.flatMap(group => group.options.map(option => option.value))).toEqual(["a::chat-1", "b::chat-1"]);
    expect(groups.flatMap(group => group.options).some(option => option.value === "")).toBe(false);
    expect(groups.map(group => group.label)).not.toContain("默认");
});

test("没有模型时目录为空，不把跟随默认当作可用模型", () => {
    expect(assistantPickerOptions(defaultConfig)).toEqual([]);
});

test("默认文本模型未选或失效时只提供真实可选模型", () => {
    for (const textModel of ["", "gone::chat-1", "off::chat-1", "a::image-1"]) {
        const groups = assistantPickerOptions({ ...config(), textModel });
        expect(groups.flatMap(group => group.options.map(option => option.value))).toEqual(["a::chat-1", "b::chat-1"]);
    }
});

test("托管模型使用公开名称，不暴露内部路由 ID", () => {
    const current = config();
    current.channels[0]!.scope = "system";
    const option = channelModelOptions(current, ["a::chat-1"])[0]!.options[0]!;
    expect(option.searchLabel).not.toContain("chat-1");
    expect(option.label).toBe("同名模型 · 渠道 A");
});
