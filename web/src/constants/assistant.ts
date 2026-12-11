/**
 * 助手偏好与轮次权限的取值表，界面标签与默认值只在这里维护。
 *
 * 取值同时由后端 assistantturns/types.go 与 agent-host/agent-config.mjs 校验，
 * test/assistant-config-contract.test.ts 保证三处一致；新增取值必须三处同时修改。
 */

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];
export const DEFAULT_THINKING_LEVEL: ThinkingLevel = "low";
export const THINKING_LEVEL_LABELS: Record<ThinkingLevel, string> = { off: "关闭", minimal: "最低", low: "低", medium: "中", high: "高" };

export const SKILL_LOADING_MODES = ["auto", "manual"] as const;
export type SkillLoadingMode = (typeof SKILL_LOADING_MODES)[number];
export const DEFAULT_SKILL_LOADING_MODE: SkillLoadingMode = "auto";
export const SKILL_LOADING_LABELS: Record<SkillLoadingMode, string> = { auto: "自动", manual: "手动" };

/** 本轮技能选择：default 按偏好加载，disabled 本轮不用技能，explicit 只用本轮选中的技能。 */
export const SKILL_MODES = ["default", "disabled", "explicit"] as const;
export type AssistantSkillMode = (typeof SKILL_MODES)[number];

export const PERMISSION_MODES = ["read-only", "canvas", "full-access"] as const;
export type AssistantPermissionMode = (typeof PERMISSION_MODES)[number];
export const DEFAULT_PERMISSION_MODE: AssistantPermissionMode = "canvas";
export const PERMISSION_MODE_COPY: Record<AssistantPermissionMode, { label: string; description: string }> = {
    "read-only": { label: "只读", description: "查看和分析，不修改内容" },
    canvas: { label: "当前画布", description: "查看素材并修改当前画布" },
    "full-access": { label: "完全访问", description: "查看素材，可修改所有画布" },
};

export const thinkingLevelOptions = THINKING_LEVELS.map((value) => ({ value, label: THINKING_LEVEL_LABELS[value] }));
export const skillLoadingOptions = SKILL_LOADING_MODES.map((value) => ({ value, label: SKILL_LOADING_LABELS[value] }));

export function isThinkingLevel(value: unknown): value is ThinkingLevel {
    return THINKING_LEVELS.includes(value as ThinkingLevel);
}

export function isSkillLoadingMode(value: unknown): value is SkillLoadingMode {
    return SKILL_LOADING_MODES.includes(value as SkillLoadingMode);
}

/** 未知或缺省的权限按默认权限处理，与后端 assistantturns.Mode 一致。 */
export function normalizePermissionMode(value: unknown): AssistantPermissionMode {
    return PERMISSION_MODES.includes(value as AssistantPermissionMode) ? (value as AssistantPermissionMode) : DEFAULT_PERMISSION_MODE;
}
