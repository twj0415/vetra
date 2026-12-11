import { expect, test } from "bun:test";
import { buildCreationGeneration, buildCreationGenerationTemplate, preparedCreationGeneration } from "@/services/creation-generation";
import { defaultModelCapabilityConfig } from "@/lib/model-capabilities";
import type { AiConfig } from "@/stores/use-config-store";
import type { GenerationContext } from "@/services/api/agent-assistant";
import { creationGenerationPreferences } from "@/pages/create/creation-generation-config";

const context: GenerationContext = { schemaVersion: 1, status: "ready", rawPrompt: "只把背景改成纯白色。", historyRevision: "history-1", constraints: [{ turnId: "earlier", text: "保留青色 vt 标识和黄绿色点缀" }], operation: "edit", prompt: "只把背景改成纯白色。\n[继承的用户约束] 保留青色 vt 标识和黄绿色点缀", references: [{ resourceId: "logo", role: "edit-target", attachment: { resourceId: "logo", kind: "image", name: "vt logo", mimeType: "image/png", bytes: 123, purpose: "analysis" } }] };
const config = { model: "channel::gpt-image-1", channels: [{ id: "channel", models: ["gpt-image-1"], modelProfiles: [{ model: "gpt-image-1", protocol: "openai-image" }] }] } as AiConfig;

test("retry preferences retain original generation options without channel credentials", () => {
    const live = { ...config, size: "1:1", quality: "high", videoSeconds: "5", apiKey: "private-key" } as AiConfig;
    const snapshot = creationGenerationPreferences("original-request", live, 2);
    live.size = "16:9"; live.model = "changed-model";
    expect(snapshot).toEqual({ requestId: "original-request", model: config.model, count: 2, options: { size: "1:1", quality: "high", videoSeconds: "5" } });
    expect(JSON.stringify(snapshot)).not.toContain("private-key");
    expect(snapshot).not.toHaveProperty("channels");
});

test("prepared conversation intent reaches the real generation request with its resource", async () => {
    const prepared = preparedCreationGeneration(context, context.rawPrompt);
    expect(prepared.prompt).toBe(context.prompt + "\n图片1：修改对象，保留未要求修改的内容");
    const built = await buildCreationGeneration("chat", "image", prepared.prompt, 1, config, prepared.attachments, prepared.intent);
    expect(built.request.prompt).toContain(context.rawPrompt);
    expect(built.request.prompt).toContain("保留青色 vt 标识和黄绿色点缀");
    expect(() => preparedCreationGeneration(context, "不同的本轮要求")).toThrow("生成准备与当前输入不一致");
    expect(built.request.input?.referenceImages).toMatchObject([{ storageKey: "resource:logo" }]);
    expect(built.request.input?.metadata).toMatchObject({ generationIntent: prepared.intent });
    expect(built.draft.references).toEqual(["logo"]);
    expect(built.draft.conversationId).toBe("chat");
    expect(built.draft.intent).toEqual(prepared.intent);
});

test("inline skill markers stay out of the media generation prompt", () => {
    const ready: GenerationContext = { schemaVersion: 1, status: "ready", rawPrompt: " 窗边的猫", historyRevision: "history-1", constraints: [], operation: "create", prompt: "窗边的猫", references: [] };
    expect(preparedCreationGeneration(ready, "@[skill:story] 窗边的猫").prompt).toBe("窗边的猫");
    expect(() => preparedCreationGeneration(ready, "@[skill:story]")).toThrow("生成准备与当前输入不一致");
});

test("clarification and mismatched resource identity cannot become a generation", () => {
    expect(() => preparedCreationGeneration({ status: "needs_clarification", question: "修改哪一张？" })).toThrow("修改哪一张");
    expect(() => preparedCreationGeneration({ status: "not_generation", reply: "前面聊到主角是一只橘猫。" })).toThrow("未发起生成");
    if (context.status !== "ready") throw new Error("fixture");
    expect(() => preparedCreationGeneration({ ...context, references: [{ ...context.references[0], resourceId: "foreign" }] })).toThrow("生成意图与参考素材顺序不一致");
    expect(() => preparedCreationGeneration({ ...context, references: [] })).toThrow("修改对象未通过校验");
    expect(() => preparedCreationGeneration({ ...context, operation: "create" })).toThrow("修改对象未通过校验");
    expect(() => preparedCreationGeneration({ ...context, references: [{ ...context.references[0], role: "audio" }] })).toThrow("修改对象未通过校验");
});

test("unsupported references are rejected instead of silently turning editing into text-to-image", async () => {
    const limited = structuredClone(config);
    const capability = defaultModelCapabilityConfig("openai-image", "gpt-image-1");
    if (!capability.image) throw new Error("fixture capability");
    capability.image.references.maxImages = 0;
    limited.channels[0].modelProfiles![0].capabilityConfig = capability;
    const prepared = preparedCreationGeneration(context);
    await expect(buildCreationGeneration("chat", "image", prepared.prompt, 1, limited, prepared.attachments, prepared.intent)).rejects.toThrow("最多支持 0");
});

test("a new creation prompt without references stays a clean create intent", async () => {
    const prepared = preparedCreationGeneration({ schemaVersion: 1, status: "ready", rawPrompt: "一只狗", historyRevision: "history-new", constraints: [], operation: "create", prompt: "一只狗", references: [] });
    expect(prepared.prompt).toBe("一只狗");
    expect(prepared.attachments).toEqual([]);
    expect(prepared.intent).toEqual({ operation: "create", references: [] });
    const built = await buildCreationGeneration("new-chat", "image", prepared.prompt, 1, config, [], prepared.intent);
    expect(built.draft.intent).toEqual(prepared.intent);
    expect(built.request.input?.referenceImages).toEqual([]);
    expect(built.request.prompt).toBe("一只狗");
});

test("prepared generation uses the prompt text and inherited constraints", () => {
    if (context.status !== "ready") throw new Error("fixture");
    expect(preparedCreationGeneration(context, context.rawPrompt).prompt).toBe(context.prompt + "\n图片1：修改对象，保留未要求修改的内容");
});

test("generation preferences keep count and omit automatic prompt style", () => {
    const live = { ...config, size: "1:1" } as AiConfig;
    const image = creationGenerationPreferences("r", live, 3, "image");
    expect(image.count).toBe(3);
    expect(image).not.toHaveProperty("promptStyle");
    expect(creationGenerationPreferences("r", live, 1, "video")).not.toHaveProperty("promptStyle");
});

test("prepared references cannot be reordered or assigned incompatible roles", () => {
    const prepared = preparedCreationGeneration(context);
    expect(() => buildCreationGeneration("chat", "image", prepared.prompt, 1, config,
        [{ ...prepared.attachments[0], resourceId: "other" }], prepared.intent)).toThrow("顺序不一致");
});

test("fixed-output image models are rejected on the creation page before any request", async () => {
    const fixed = { model: "channel::midjourney-v8.2", channels: [{ id: "channel", models: ["midjourney-v8.2"], modelProfiles: [{ model: "midjourney-v8.2", protocol: "openai-image" }] }] } as AiConfig;
    await expect(buildCreationGeneration("chat", "image", "一只猫", 1, fixed, [])).rejects.toThrow("创作页暂不支持");
    await expect(buildCreationGenerationTemplate("chat", "image", "一只猫", fixed)).rejects.toThrow("每次固定生成 4 张");
});
