import { expect, test } from "bun:test";
import { creationReplyPrompts } from "../src/pages/create/creation-reply-prompt";

test("named cat prompts exclude introductions, alternatives and mode instructions", () => {
    const reply = "这是一只猫的图片提示词，可以直接用：\n\n**主版本（写实摄影）**\n\n> 一只橘白短毛猫，蹲坐在浅色木地板上。\n> 午后自然光，毛发细节丰富。\n\n**English 版（部分模型对英文更稳）**\n\n> A cat sitting on a light wood floor.\n\n**反向词**：多腿、水印\n\n- 水彩：手绘水彩\n\n我现在是文本模式，切到图片模式再生成。";
    expect(creationReplyPrompts(reply)).toEqual([
        { label: "主版本（写实摄影）", text: "一只橘白短毛猫，蹲坐在浅色木地板上。\n午后自然光，毛发细节丰富。" },
        { label: "English 版（部分模型对英文更稳）", text: "A cat sitting on a light wood floor." },
    ]);
});

test("single video prompt preserves all lines and requested constraints", () => {
    expect(creationReplyPrompts("### 视频提示词\r\n\r\n> 猫走向窗边。\r\n>\r\n> 镜头缓慢推进，避免文字和水印。\r\n\r\n完成。"))
        .toEqual([{ label: "视频提示词", text: "猫走向窗边。\n\n镜头缓慢推进，避免文字和水印。" }]);
});

test("named fenced prompt preserves content without fence markers", () => {
    expect(creationReplyPrompts("图片提示词：\n```text\n海报标题：提示词创作\n保持标题原文，不要改变文字。\n```\n说明：可以改背景。"))
        .toEqual([{ label: "图片提示词", text: "海报标题：提示词创作\n保持标题原文，不要改变文字。" }]);
});

test("ambiguous prose and ordinary quotations remain intact", () => {
    for (const reply of ["参考这张图，画一只猫", "> 故事里的人说：画一只猫。\n\n继续讲故事。", "修改代码：\n```ts\nconst prompt = 'cat';\n```", "**提示词说明**\n这个概念的意思如下。\n> 这里是普通引语。"])
        expect(creationReplyPrompts(reply)).toEqual([{ label: "完整回复", text: reply }]);
});

test("unfinished fence does not silently truncate the reply", () => {
    const reply = "图片提示词\n```text\n一只猫\n后续说明";
    expect(creationReplyPrompts(reply)).toEqual([{ label: "完整回复", text: reply }]);
});

test("negative prompt is not offered as an independent generation prompt", () => {
    expect(creationReplyPrompts("**图片提示词**\n> 提示词海报，简洁背景。\n\n**反向提示词**\n> 多腿、水印"))
        .toEqual([{ label: "图片提示词", text: "提示词海报，简洁背景。" }]);
});
