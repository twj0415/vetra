import { generationContextOptions } from "@/lib/generation-context-options";
import { modelCapabilityConfigFor, normalizeVideoValue } from "@/lib/model-capabilities";
import { selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";
import type { CreationInputSettings } from "@/services/assistant-attachments";
import type { AssistantSkillSelection } from "@/services/api/agent-assistant";
import type { Skill } from "@/services/api/skills";
import { creationGenerationConfig } from "./creation-generation-config";

export function snapshotInspirationCreation(config: AiConfig, settings: CreationInputSettings): CreationInputSettings {
    const next = structuredClone(settings);
    // 只保存创作参数白名单，渠道凭据和其他运行配置不进入作品。
    for (const kind of ["image", "video"] as const) next[kind].options = generationContextOptions(next[kind].options);
    if (next.mode !== "text") {
        const kind = next.mode;
        const normalized = creationGenerationConfig(config, kind, next[kind].options, next[kind].model);
        if (kind === "video") {
            const profile = modelCapabilityConfigFor(normalized, next.video.model).video;
            if (profile) {
                const video = normalizeVideoValue(profile, { seconds: normalized.videoSeconds, ratio: normalized.size, resolution: normalized.vquality });
                Object.assign(normalized, { videoSeconds: video.seconds, size: video.ratio, vquality: video.resolution });
            }
        }
        next[kind].options = generationContextOptions(normalized);
    }
    return next;
}

export function validateInspirationCreation(config: AiConfig, settings: CreationInputSettings) {
    if (settings.mode === "text") return;
    const kind = settings.mode, state = settings[kind];
    if (!selectableModelsByCapability(config, kind).includes(state.model)) throw new Error("当前创作模型不可用，请在创作页重新选择模型");
    const normalized = snapshotInspirationCreation(config, settings);
    if (Object.entries(state.options).some(([key, value]) => normalized[kind].options[key] !== value)) throw new Error("当前创作参数与模型能力不符，请在创作页重新确认参数");
}

export function validateInspirationReferences(config: AiConfig, settings: CreationInputSettings, bytes: number[]) {
    if (settings.mode === "text" || !bytes.length) return;
    const capability = modelCapabilityConfigFor(config, settings[settings.mode].model);
    const refs = settings.mode === "image" ? capability.image?.references : capability.video?.references;
    if (!refs || bytes.length > refs.maxImages) throw new Error(`当前模型最多支持 ${refs?.maxImages || 0} 张参考图，请编辑作品或调整当前模型`);
    if (bytes.some(size => size > refs.maxImageBytes)) throw new Error("参考图超过当前模型的文件大小限制");
}

export function inspirationSkills(ids: string[], available: Skill[]): AssistantSkillSelection[] {
    return ids.map(id => {
        const skill = available.find(value => value.skillId === id && value.status === 1 && !value.disabled);
        if (!skill?.versionId || !skill.contentHash) throw new Error("关联技能已删除、停用或暂不可用，请编辑作品重新关联");
        return { skillId: skill.skillId, versionId: skill.versionId, contentHash: skill.contentHash, skillName: skill.skillName, version: skill.version };
    });
}
