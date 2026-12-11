import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ModelCapabilityEditor } from "../src/components/model-capability-editor";
import { defaultModelCapabilityConfig, normalizeModelCapabilityConfig } from "../src/lib/model-capabilities";
import { agentAssistantFailureText } from "../src/services/api/agent-assistant";

test("文本工具模式默认严格，历史省略值保持省略，显式兼容不丢失", () => {
    const config = defaultModelCapabilityConfig("chat-completion");
    expect(config.text?.toolParameterMode).toBe("strict");
    delete config.text!.toolParameterMode;
    expect(normalizeModelCapabilityConfig(config).text?.toolParameterMode).toBeUndefined();
    config.text!.toolParameterMode = "compatible";
    expect(normalizeModelCapabilityConfig(JSON.parse(JSON.stringify(config))).text?.toolParameterMode).toBe("compatible");
});

test("文本设置展示工具模式及生效范围，参考素材分区不重复展示", () => {
    const config = defaultModelCapabilityConfig("chat-completion");
    const markup = renderToStaticMarkup(<ModelCapabilityEditor capability="text" protocol="chat-completion" value={config} />);
    expect(markup).toContain("工具参数模式");
    expect(markup).toContain("严格模式（默认）");
    expect(markup).toContain("保存后对新轮次生效");
    expect(markup).toContain("不代表已验证模型支持");
    const references = renderToStaticMarkup(<ModelCapabilityEditor capability="text" protocol="chat-completion" value={config} section="references" />);
    expect(references).not.toContain("工具参数模式");
});

test("严格模式报错区分本地配置、上游拒绝和 Schema，说明媒体尚未生成", () => {
    for (const [reason, fragment] of [
        ["generation_context_strict_unavailable", "本机的模型调用设置没有生效"],
        ["generation_context_strict_unsupported", "不支持严格调用方式"],
        ["generation_context_schema_unsupported", "不接受这次的参数格式"],
    ]) {
        const text = agentAssistantFailureText(reason);
        expect(text).toContain(fragment);
        expect(text).toContain("还没开始生成");
        expect(text).not.toBe("回复未完成");
    }
});

