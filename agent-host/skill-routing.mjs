// Routing records describe model decisions; only Go grants resource/tool access.
import { sameSkillPin } from './skill-resource.mjs';
import { skillRoutingMode } from './agent-config.mjs';

export const SKILL_ROUTING_POLICY = 'creation-skills-v1';
const fail = reason => Object.assign(new Error(reason), { reason });
const bounded = (value, maximum) => typeof value === 'string' && value.trim() && value.length <= maximum;

export function newSkillRouting(pins = [], config, override) {
  return { policyVersion: SKILL_ROUTING_POLICY, mode: skillRoutingMode(pins, config, override), selected: pins,
    matches: [], stages: [], changes: [] };
}

export function assertSkillRoute(route, pin) {
  if (route?.mode === 'disabled' || route?.mode === 'manual') throw fail('skill_loading_disabled: 本轮不自动加载技能，请由用户指定技能');
  if (route?.mode === 'explicit' && !route.selected.some(selected => sameSkillPin(selected, pin))) {
    throw fail('skill_selection_conflict: 用户已指定技能，不能静默替换；请说明不适用原因并请用户改选自动或其他技能');
  }
  const previous = route?.matches.at(-1);
  if (previous?.status === 'loaded' && previous.pin.skillId !== pin.skillId &&
      !route.stages.some(stage => sameSkillPin(stage.pin, previous.pin))) {
    throw fail('skill_handoff_required: 加载下一阶段前，用 skill_use 记录前一技能的产出与交接，或说明无法采用的原因');
  }
}

export function skillStage(route, loaded, args, turnId) {
  if (!route || !bounded(args?.id, 200) || !bounded(args.phase, 100) || !bounded(args.summary, 1200) ||
      !['completed', 'blocked'].includes(args.status) || !bounded(args.artifactType, 100)) throw fail('invalid_skill_stage');
  const resource = loaded.find(item => item.turnId === turnId && item.skillId === args.id);
  if (!resource) throw fail('skill_not_loaded: 先读取本轮技能，不能把候选或历史技能记为已采用');
  const previous = route.stages.at(-1);
  const pin = { skillId: resource.skillId, versionId: resource.versionId, contentHash: resource.contentHash };
  const stage = { phase: args.phase.trim(), pin, skillName: resource.name, version: resource.version,
    status: args.status, summary: args.summary.trim(), evidence: 'assistant-report',
    ...(previous ? { inputFrom: previous.phase } : {}),
    ...(args.status === 'completed' ? { output: { kind: 'reply', ref: `reply:${turnId}:${args.phase.trim()}`, artifactType: args.artifactType.trim() } } : {}) };
  const existing = route.stages.find(item => item.phase === stage.phase);
  if (existing) {
    // Safe replay must never append or silently rewrite a completed stage.
    if (sameSkillPin(existing.pin, stage.pin) && existing.status === stage.status &&
        existing.summary === stage.summary && existing.output?.artifactType === stage.output?.artifactType) return existing;
    throw fail('skill_stage_conflict');
  }
  if (route.stages.length >= 8) throw fail('skill_stage_limit');
  route.stages.push(stage);
  return stage;
}

export const SKILL_USE_PARAMETERS = { type: 'object', properties: {
  id: { type: 'string', description: '本轮已加载的技能 id' },
  phase: { type: 'string', description: '唯一的阶段名称，最多 100 字符' },
  status: { type: 'string', enum: ['completed', 'blocked'] },
  summary: { type: 'string', description: '实际产出及供下一阶段使用的交接摘要；受阻时说明缺失输入、工具或不适用原因' },
  artifactType: { type: 'string', description: '产出类型，如剧本、分镜、图片提示词；不代表已创建媒体文件' },
}, required: ['id', 'phase', 'status', 'summary', 'artifactType'], additionalProperties: false };
