// This is the user's request policy, not a verified provider capability.
export function toolParameterMode(value = 'strict') {
  if (value === 'strict' || value === 'compatible') return value;
  throw Object.assign(new Error('工具参数模式配置无效，请重新保存该文本模型的设置。'), { reason: 'model_tool_parameter_mode_invalid' });
}

export function toolParameterCompat(api, value = 'strict') {
  const enabled = toolParameterMode(value) === 'strict';
  return api === 'anthropic-messages' ? { supportsStrictTools: enabled } : { supportsStrictMode: enabled };
}

// The official registry resolves a model for each request. Read the admitted
// turn's pin here so restart recovery cannot change its sampling policy.
export function withToolParameterMode(provider, getMode) {
  const project = models => models.map(model => ({ ...model,
    compat: { ...model.compat, ...toolParameterCompat(model.api, getMode()) } }));
  return { ...provider, getModels: () => project(provider.getModels()),
    ...(provider.getAllModels ? { getAllModels: () => project(provider.getAllModels()) } : {}) };
}

// A generation preparation offers only its result tool. Forcing that call saves
// the extra request a prose answer costs (the host would ask once more). Only in
// strict mode: compatible mode sends the plainest request a channel accepts.
// Anthropic rejects a forced tool while extended thinking is on, so it keeps the reminder.
export function preparationToolChoice(api, mode, toolName) {
  if (toolParameterMode(mode) !== 'strict') return undefined;
  if (api === 'openai-completions') return { type: 'function', function: { name: toolName } };
  if (api === 'openai-responses') return { type: 'function', name: toolName };
  return undefined;
}

// Arguments of pi-ai stream(model, context, options): only a preparation request
// that actually carries the result tool gets the forced choice.
export function preparationStreamArgs([model, context, options, ...rest], input, toolName, availableToolNames = []) {
  const carriesTool = context?.tools?.some(tool => tool?.name === toolName)
    || availableToolNames.includes(toolName);
  const forced = input?.generationPreparation && carriesTool
    ? preparationToolChoice(model?.api, input.toolParameterMode ?? 'strict', toolName) : undefined;
  return forced ? [model, context, { ...options, toolChoice: forced }, ...rest] : [model, context, options, ...rest];
}

export function generationContextSamplingFailure(error) {
  const message = String(error || '');
  if (/tool_choice/i.test(message) && /(?:unsupported|not supported|does not support|invalid|unknown|unrecognized|不支持|无法识别)/i.test(message)) {
    return { errorReason: 'generation_context_tool_choice_unsupported',
      error: '当前模型渠道不接受指定工具调用，尚未发起媒体生成。请在该文本模型设置中将工具参数模式改为兼容模式后重试。' };
  }
  if (/requires JSON-schema constrained sampling, but strict tools are unsupported/i.test(message)) {
    return { errorReason: 'generation_context_strict_unavailable',
      error: '本地严格工具配置未生效，尚未请求模型或发起媒体生成。请重新保存该文本模型的工具参数模式后重试。' };
  }
  if (/requires JSON-schema constrained sampling, but/i.test(message) ||
      /(?:invalid|unsupported|not supported)[\s\S]{0,100}(?:json.?schema|schema)|(?:json.?schema|schema)[\s\S]{0,100}(?:invalid|unsupported|not supported)/i.test(message)) {
    return { errorReason: 'generation_context_schema_unsupported',
      error: '工具参数 Schema 未被接受，尚未发起媒体生成。这不代表模型完全不支持严格模式；请检查渠道协议，或在该文本模型设置中选择兼容模式后重试。' };
  }
  // strict 前面不能紧跟字母：restricted、district 之类的权限或地区限制不是严格模式问题。
  if (/(?:(?<![a-z])strict|严格模式)/i.test(message) &&
      /(?:unsupported|not supported|does not support|unrecognized|unknown parameter|不支持|无法识别)/i.test(message)) {
    return { errorReason: 'generation_context_strict_unsupported',
      error: '当前模型渠道拒绝了严格工具参数，尚未发起媒体生成。请在该文本模型设置中将工具参数模式改为兼容模式，或更换支持严格工具调用的渠道后重试。' };
  }
  return null;
}
