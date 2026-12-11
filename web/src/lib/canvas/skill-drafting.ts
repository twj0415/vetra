import { buildGenerationConfig } from "@/lib/canvas/canvas-project-generation";
import { PromptTemplateOperation, promptTemplateTaskPlaceholder } from "@/lib/prompts";
import { runBackendGenerationTask } from "@/services/api/generation-task";
import type { AiConfig } from "@/stores/use-config-store";
import { parseOutputContract } from "@/lib/structured-output";

export type SkillDraft = {
    skillName: string;
    description: string;
    instruction: string;
    tag?: string;
};

const MAX_NAME_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 500;

export function parseSkillDraft(text: string): SkillDraft {
    const draft = parseOutputContract<SkillDraft>(text, "skill-draft/v1");
    if (!draft.skillName.trim() || !draft.description.trim() || !draft.instruction.trim()) {
        throw new Error("技能草稿名称、简介和指令不能为空");
    }
    if (draft.skillName.length > MAX_NAME_LENGTH || draft.description.length > MAX_DESCRIPTION_LENGTH) {
        throw new Error("技能草稿名称或简介超出长度限制");
    }
    return draft;
}

export async function generateSkillDraft(idea: string, config: AiConfig, signal?: AbortSignal): Promise<SkillDraft> {
    const generationConfig = buildGenerationConfig(config, undefined, "text");
    const result = await runBackendGenerationTask({
        mode: "text",
        prompt: promptTemplateTaskPlaceholder("技能草稿"),
        config: generationConfig,
        metadata: {
            source: "skill-draft",
            promptTemplateOperation: PromptTemplateOperation.SkillDraft,
            promptTemplateVariables: { 用户想法: idea.trim() },
        },
        signal,
    });
    return parseSkillDraft(result.text || "");
}
