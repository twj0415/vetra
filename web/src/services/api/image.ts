import { requestWithStrictFallback, ToolProtocolHTTPError } from "@/services/api/tool-protocol";
import { resolveModelRequestConfig, type AiConfig } from "@/stores/use-config-store";
import { withOpenAIPromptCacheKey } from "@/lib/openai-prompt-cache";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import type { AiTextMessage, RequestOptions, ResponseFunctionTool, ResponseInputMessage, ToolChoice, ToolResponseResult } from "@/services/api/image-contracts";
import { readAxiosError } from "@/services/api/image-response";
import { toChatCompletionMessages, toChatCompletionToolChoice, toClaudeBody, toGeminiBody, toGeminiToolOptions, toResponseInput, toResponseTool, withSystemMessage } from "@/services/api/image-protocols";
import { requestGeminiStreamingResponse, requestStreamingChatCompletion, requestStreamingClaude, requestStreamingResponse } from "@/services/api/image-streaming";
export { buildBackendToolRequests } from "@/services/api/image-protocols";
export type { AiTextContentPart, AiTextMessage, ResponseFunctionTool, ResponseInputMessage, ResponseToolCall, ToolChoice, ToolResponseResult } from "@/services/api/image-contracts";

export async function requestImageQuestion(config: AiConfig, messages: AiTextMessage[], onDelta: (text: string) => void, options?: RequestOptions) {
    const requestConfig = resolveModelRequestConfig(config, config.model || config.textModel);
    try {
        if (requestConfig.apiFormat === "gemini") {
            const answer = (await requestGeminiStreamingResponse(requestConfig, toGeminiBody(requestConfig, messages), onDelta, options)).content || "没有返回内容";
            if (answer === "没有返回内容") onDelta(answer);
            return answer;
        }
        if (requestConfig.interfaceType === "claude-api") {
            const answer = (await requestStreamingClaude(requestConfig, toClaudeBody(requestConfig, messages), onDelta, options)).content || "没有返回内容";
            if (answer === "没有返回内容") onDelta(answer);
            return answer;
        }
        if (requestConfig.interfaceType === "chat-completion" || !requestConfig.interfaceType) {
            const answer =
                (
                    await requestStreamingChatCompletion(
                        requestConfig,
                        {
                            model: requestConfig.model,
                            messages: toChatCompletionMessages(withSystemMessage(requestConfig, messages)),
                        },
                        onDelta,
                        options,
                    )
                ).content || "没有返回内容";
            if (answer === "没有返回内容") onDelta(answer);
            return answer;
        }
        const answer =
            (
                await requestStreamingResponse(
                    requestConfig,
                    {
                        model: requestConfig.model,
                        input: toResponseInput(withSystemMessage(requestConfig, messages)),
                    },
                    onDelta,
                    options,
                )
            ).content || "没有返回内容";
        if (answer === "没有返回内容") onDelta(answer);
        return answer;
    } catch (error) {
        throw new Error(readAxiosError(error, "请求失败"));
    }
}

export async function requestToolResponse(config: AiConfig, messages: ResponseInputMessage[], tools: ResponseFunctionTool[], toolChoice: ToolChoice = "auto", onDelta?: (text: string) => void, options?: RequestOptions): Promise<ToolResponseResult> {
    const requestConfig = resolveModelRequestConfig(config, config.model || config.textModel);
    const mode = modelCapabilityConfigFor(config, config.model || config.textModel).text?.toolParameterMode ?? "strict";
    const toolOptions = { ...options, toolProtocol: true };
    try {
        if (requestConfig.apiFormat === "gemini") {
            if (mode === "strict" && tools.some(tool => tool.function.strict === true)) {
                throw new Error("当前 Gemini 工具协议没有 strict 参数。请为此文本模型显式选择兼容模式，结果仍会在本地校验，或改用支持严格工具参数的模型。");
            }
            return await requestGeminiStreamingResponse(requestConfig, toGeminiBody(requestConfig, messages, toGeminiToolOptions(tools, toolChoice)), onDelta, options);
        }
        if (requestConfig.interfaceType === "claude-api") {
            return await requestWithStrictFallback(tools, mode, "claude-api", definitions =>
                requestStreamingClaude(requestConfig, toClaudeBody(requestConfig, messages, definitions), onDelta, toolOptions), options?.signal);
        }
        if (requestConfig.interfaceType === "chat-completion" || !requestConfig.interfaceType) {
            return await requestWithStrictFallback(tools, mode, "chat-completion", definitions =>
                requestStreamingChatCompletion(requestConfig, {
                    model: requestConfig.model,
                    messages: toChatCompletionMessages(withSystemMessage(requestConfig, messages)),
                    tools: definitions,
                    tool_choice: toChatCompletionToolChoice(toolChoice),
                    parallel_tool_calls: false,
                }, onDelta, toolOptions), options?.signal);
        }
        return await requestWithStrictFallback(tools, mode, "responses", definitions => requestStreamingResponse(
            requestConfig,
            withOpenAIPromptCacheKey({
                model: requestConfig.model,
                input: toResponseInput(withSystemMessage(requestConfig, messages)),
                tools: definitions.map(toResponseTool),
                tool_choice: toolChoice,
                parallel_tool_calls: false,
            }, options?.promptCacheKey),
            onDelta,
            toolOptions,
        ), options?.signal);
    } catch (error) {
        if (error instanceof ToolProtocolHTTPError) throw error;
        throw new Error(readAxiosError(error, "请求失败"));
    }
}

export { fetchChannelModels, fetchImageModels } from "@/services/api/image-models";
export type { ChannelModelFetchResult } from "@/services/api/image-models";
