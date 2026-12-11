// 助手偏好与轮次权限的取值表。与 web/src/constants/assistant.ts、backend/internal/assistantturns/types.go
// 一致，web/test/assistant-config-contract.test.ts 校验三处相同；新增取值必须三处同时修改。
export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high'];
export const DEFAULT_THINKING_LEVEL = 'low';
export const SKILL_LOADING_MODES = ['auto', 'manual'];
export const DEFAULT_SKILL_LOADING = 'auto';
export const SKILL_MODES = ['default', 'disabled', 'explicit'];
export const PERMISSION_MODES = ['read-only', 'canvas', 'full-access'];
export const DEFAULT_PERMISSION_MODE = 'canvas';

export function turnAgentConfig(value, fallbackThinking = DEFAULT_THINKING_LEVEL) {
  const config = { agentThinkingLevel: value?.agentThinkingLevel ?? fallbackThinking,
    agentSkillLoading: value?.agentSkillLoading ?? DEFAULT_SKILL_LOADING };
  if (!THINKING_LEVELS.includes(config.agentThinkingLevel) || !SKILL_LOADING_MODES.includes(config.agentSkillLoading)) {
    throw Object.assign(new Error('invalid_agent_config'), { reason: 'invalid_agent_config' });
  }
  return config;
}

export function skillRoutingMode(pins = [], config, override = 'default') {
  if (!SKILL_MODES.includes(override) || (override === 'disabled' && pins.length) || (override === 'explicit' && !pins.length)) {
    throw Object.assign(new Error('invalid_skill_selection'), { reason: 'invalid_skill_selection' });
  }
  if (override === 'disabled') return 'disabled';
  if (pins.length) return 'explicit';
  return config?.agentSkillLoading === 'manual' ? 'manual' : 'auto';
}
