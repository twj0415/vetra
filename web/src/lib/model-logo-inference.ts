import { MODEL_SERVICE_PRESETS, servicePresetFor } from "@/lib/model-service-presets";
import { modelIcon, modelOptionName, resolveModelChannel, type AiConfig } from "@/stores/use-config-store";

// 模型未手动指定 Logo 时，按上游模型名推断品牌。只作展示兜底，不写回渠道配置。
// 顺序有意义：先匹配更具体的产品名（veo、sora、seedance），再匹配通用家族名（gpt、o 系列）。
const MODEL_LOGO_RULES: Array<[RegExp, string]> = [
    [/gemini|veo|imagen|nano[\s-]?banana|gemma/, "Gemini"],
    [/sora/, "Sora"],
    [/gpt|dall-?e|chatgpt|openai|^o\d(\b|-)/, "OpenAI"],
    [/claude/, "Claude"],
    [/grok/, "Grok"],
    [/deepseek/, "DeepSeek"],
    [/jimeng/, "Jimeng"],
    [/seedance|seedream|seededit|doubao/, "Doubao"],
    [/qwen|wan\d|wanx|tongyi/, "Qwen"],
    [/kling/, "Kling"],
    [/hailuo/, "Hailuo"],
    [/minimax|abab|speech-0/, "Minimax"],
    [/midjourney|^mj[-_]/, "Midjourney"],
    [/flux/, "Flux"],
    [/runway|gen-?[34]/, "Runway"],
    [/luma/, "Luma"],
    [/vidu/, "Vidu"],
    [/hunyuan/, "Hunyuan"],
    [/glm|cogview|cogvideo/, "Zhipu"],
    [/kimi|moonshot/, "Kimi"],
    [/stable-?diffusion|sdxl|sd3/, "Stability"],
    [/suno/, "Suno"],
    [/eleven/, "ElevenLabs"],
    [/mistral/, "Mistral"],
    [/llama/, "Meta"],
    [/ideogram/, "Ideogram"],
    [/recraft/, "Recraft"],
    [/pika/, "Pika"],
    [/ernie|wenxin/, "Wenxin"],
];

export function inferModelLogoIcon(model?: string) {
    const name = model?.trim().toLowerCase();
    if (!name) return "";
    return MODEL_LOGO_RULES.find(([pattern]) => pattern.test(name))?.[1] || "";
}

/** 手动配置的 Logo 优先；其次按模型名推断；最后只对官方服务地址使用服务商 Logo。 */
export function modelLogoIcon(config: AiConfig, value: string) {
    if (!value) return "";
    const configured = modelIcon(config, value);
    if (configured) return configured;
    const inferred = inferModelLogoIcon(modelOptionName(value));
    if (inferred) return inferred;
    const preset = servicePresetFor(resolveModelChannel(config, value));
    return preset === "compatible" ? "" : MODEL_SERVICE_PRESETS.find((item) => item.id === preset)?.icon || "";
}
