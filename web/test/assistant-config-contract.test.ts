import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { DEFAULT_PERMISSION_MODE, DEFAULT_SKILL_LOADING_MODE, DEFAULT_THINKING_LEVEL, PERMISSION_MODES, SKILL_LOADING_MODES, SKILL_MODES, THINKING_LEVELS } from "@/constants/assistant";
import { DEFAULT_CONTEXT_WINDOW, DEFAULT_MAX_OUTPUT_TOKENS } from "@/lib/model-capabilities";

// 助手取值在前端、Go 后端和 agent-host 各有一份；三处任何一处改动都必须同步，否则请求会被另一端拒绝。
const repo = resolve(import.meta.dir, "../..");
const goSource = readFileSync(resolve(repo, "backend/internal/assistant/turn_config.go"), "utf8");
const hostSource = readFileSync(resolve(repo, "agent-host/agent-config.mjs"), "utf8");

function goConstant(name: string) {
    const match = new RegExp(`\\b${name}\\s*=\\s*"([^"]+)"`).exec(goSource);
    if (!match) throw new Error(`Go constant ${name} not found`);
    return match[1];
}

function goList(name: string) {
    const match = new RegExp(`\\b${name}\\s*=\\s*\\[\\]string\\{([^}]*)\\}`).exec(goSource);
    if (!match) throw new Error(`Go list ${name} not found`);
    return match[1].split(",").map((item) => item.trim()).filter(Boolean).map((item) => (item.startsWith('"') ? item.slice(1, -1) : goConstant(item)));
}

function hostValue(name: string) {
    const match = new RegExp(`export const ${name} = (\\[[^\\]]*\\]|'[^']*');`).exec(hostSource);
    if (!match) throw new Error(`agent-host constant ${name} not found`);
    return JSON.parse(match[1].replaceAll("'", '"'));
}

describe("助手取值三端一致", () => {
    test("上下文与输出默认容量", () => {
        const limits = readFileSync(resolve(repo, "backend/internal/assistant/provider.go"), "utf8");
        const host = readFileSync(resolve(repo, "agent-host/canvas-turn.mjs"), "utf8");
        for (const [goName, hostName, expected] of [
            ["DefaultContextWindow", "DEFAULT_CONTEXT_WINDOW", DEFAULT_CONTEXT_WINDOW],
            ["DefaultMaxOutputTokens", "DEFAULT_MAX_OUTPUT_TOKENS", DEFAULT_MAX_OUTPUT_TOKENS],
        ] as const) {
            expect(Number(new RegExp(`\\b${goName}\\s*=\\s*(\\d+)`).exec(limits)?.[1])).toBe(expected);
            expect(Number(new RegExp(`export const ${hostName} = (\\d+);`).exec(host)?.[1])).toBe(expected);
        }
    });

    test("思考等级", () => {
        expect(goList("ThinkingLevels")).toEqual([...THINKING_LEVELS]);
        expect(hostValue("THINKING_LEVELS")).toEqual([...THINKING_LEVELS]);
        expect(goConstant("DefaultThinkingLevel")).toBe(DEFAULT_THINKING_LEVEL);
        expect(hostValue("DEFAULT_THINKING_LEVEL")).toBe(DEFAULT_THINKING_LEVEL);
    });

    test("技能加载与本轮技能模式", () => {
        expect(goList("SkillLoadingModes")).toEqual([...SKILL_LOADING_MODES]);
        expect(hostValue("SKILL_LOADING_MODES")).toEqual([...SKILL_LOADING_MODES]);
        expect(goConstant("DefaultSkillLoading")).toBe(DEFAULT_SKILL_LOADING_MODE);
        expect(hostValue("DEFAULT_SKILL_LOADING")).toBe(DEFAULT_SKILL_LOADING_MODE);
        expect(goList("SkillModes")).toEqual([...SKILL_MODES]);
        expect(hostValue("SKILL_MODES")).toEqual([...SKILL_MODES]);
    });

    test("权限模式", () => {
        expect(goList("PermissionModes")).toEqual([...PERMISSION_MODES]);
        expect(hostValue("PERMISSION_MODES")).toEqual([...PERMISSION_MODES]);
        expect(goConstant("PermissionCanvas")).toBe(DEFAULT_PERMISSION_MODE);
        expect(hostValue("DEFAULT_PERMISSION_MODE")).toBe(DEFAULT_PERMISSION_MODE);
    });
});
