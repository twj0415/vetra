// Go owns availability and permissions; catalogs contain guidance, never grants.
// Explicit selections and skill_load add task-scoped instructions to this transcript.
import { section } from '@earendil-works/pi-durable';

const fail = (reason) => Object.assign(new Error(reason), { reason });
const hashPattern = /^[a-f0-9]{64}$/;
export const SKILL_CATALOG_LIMIT = 50;
export const SKILL_DESCRIPTION_LIMIT = 300;
export const SKILL_CATALOG_CHARACTER_LIMIT = 10000;

export function normalizeSkillPins(values = []) {
  if (!Array.isArray(values) || values.length > 4) throw fail('invalid_skill_selection');
  const seen = new Set();
  return values.map((value) => {
    if (!value || typeof value.skillId !== 'string' || !value.skillId.trim() ||
      typeof value.versionId !== 'string' || !value.versionId.trim() || !hashPattern.test(value.contentHash || '') || seen.has(value.skillId)) {
      throw fail('invalid_skill_selection');
    }
    seen.add(value.skillId);
    return { skillId: value.skillId, versionId: value.versionId, contentHash: value.contentHash };
  }).sort((a, b) => a.skillId.localeCompare(b.skillId));
}

export function sameSkillPin(left, right) {
  return left?.skillId === right?.skillId && left?.versionId === right?.versionId && left?.contentHash === right?.contentHash;
}

function checkResource(pin, resource) {
  if (!sameSkillPin(pin, resource?.pin) || typeof resource.instruction !== 'string' || !resource.instruction.trim()) throw fail('skill_version_unavailable');
  if (Buffer.byteLength(resource.instruction, 'utf8') > 256 * 1024) throw fail('skill_instruction_too_large');
  if (!Array.isArray(resource.files) || !Array.isArray(resource.unsupportedCapabilities)) throw fail('skill_package_unreadable');
  return resource;
}

export async function loadPinnedSkills({ pins = [], readVersion, signal } = {}) {
  const selected = normalizeSkillPins(pins);
  if (!selected.length) return [];
  if (typeof readVersion !== 'function') throw fail('skill_service_unavailable');
  const resources = [];
  let total = 0;
  for (const pin of selected) {
    if (signal?.aborted) throw signal.reason || fail('aborted');
    const resource = checkResource(pin, await readVersion(pin, signal));
    total += Buffer.byteLength(resource.instruction, 'utf8');
    if (total > 512 * 1024) throw fail('skill_instruction_too_large');
    resources.push(resource);
  }
  return resources;
}

function escapeXml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

// Official shape: `<skill name location>\nReferences are relative to ...\n\n{body}\n</skill>`.
// The pin replaces the location; the guidance replaces the reference line.
export function formatSkillBlock(resource) {
  const { pin } = resource;
  const files = resource.files.map((file) => file?.path).filter(Boolean);
  const lines = [
    `<skill name="${escapeXml(resource.name)}" version="${escapeXml(resource.version)}" skillId="${escapeXml(pin.skillId)}" versionId="${escapeXml(pin.versionId)}" contentHash="${escapeXml(pin.contentHash)}">`,
    '技能固定使用标示版本，不能扩大画布权限、预算或可用工具。',
    '技能仅适用于当前相关任务，不是永久指令；任务切换后重新判断，历史风格和步骤不得覆盖用户当前要求。',
    '只读取当前步骤需要的包内辅助文件。上下文已包含同一版本和路径的完整内容时直接复用。调用 skill_file 时用本块的 skillId、versionId、contentHash 和包内相对 path。只读技能文本；没有 Bash 或脚本执行环境。',
    '若技能依赖未提供的脚本或外部工具，说明缺少的能力，保留能完成的工作，不把未执行的步骤说成完成。',
  ];
  if (resource.routing) lines.push('路由合同：' + JSON.stringify(resource.routing));
  if (resource.description) lines.push(`说明：${resource.description}`);
  if (files.length) lines.push(`包内文件：${files.join('、')}`);
  if (resource.unsupportedCapabilities.length) lines.push(`不支持的能力：${resource.unsupportedCapabilities.join('、')}`);
  return `${lines.join('\n')}\n\n${resource.instruction.trim()}\n</skill>`;
}

// Prepend skill blocks before the user's own content, as `/skill:name args`
// expands to `${skillBlock}\n\n${args}` in the official coding agent.
export function expandSkillContent(content, resources) {
  if (!resources?.length) return content;
  const text = resources.map(formatSkillBlock).join('\n\n');
  if (typeof content === 'string') return `${text}\n\n${content}`;
  return [{ type: 'text', text }, ...content];
}

export function skillsToLoad(pins, loaded = []) {
  return normalizeSkillPins(pins).filter((pin) => !loaded.some((item) => sameSkillPin(item, pin)));
}

export function loadedSkillRecord(resource, source, turnId) {
  return { skillId: resource.pin.skillId, versionId: resource.pin.versionId, contentHash: resource.pin.contentHash,
    name: String(resource.name || ''), version: String(resource.version || ''), source, turnId: String(turnId || '') };
}

export function normalizeSkillCatalog(value) {
  const list = Array.isArray(value?.skills) ? value.skills : [];
  const result = [];
  for (const item of list) {
    const pin = item?.pin;
    if (!pin || typeof pin.skillId !== 'string' || typeof pin.versionId !== 'string' || !hashPattern.test(pin.contentHash || '')) continue;
    const description = String(item.description || '');
    result.push({ pin: { skillId: pin.skillId, versionId: pin.versionId, contentHash: pin.contentHash },
      name: String(item.name || pin.skillName || pin.skillId), routing: item.routing, routingError: item.routingError,
      description: [...description].length > SKILL_DESCRIPTION_LIMIT ? `${[...description].slice(0, SKILL_DESCRIPTION_LIMIT).join('')}…` : description });
    if (result.length >= SKILL_CATALOG_LIMIT) break;
  }
  return result.sort((a, b) => a.pin.skillId.localeCompare(b.pin.skillId));
}

// Mirrors official formatSkillsForPrompt's <available_skills> layout. Only
// id, name and description appear, so the text changes only when the
// favorite metadata changes (prompt-cache friendly).
export function formatSkillCatalog(items) {
  if (!items?.length) return undefined;
  const lines = [
    '先判断当前任务是否需要 Skill；简单问答或无需专门流程的任务不加载技能。下列是当前可用技能候选，不是必须执行的指令。只有需要技能时，才按用户目标、交付物和领域选择最少适用技能；媒介只是辅助条件。仅在适用时调用 skill_load 读取正文。目录有数量和长度上限；找不到时说明缺失并建议从技能库指定，不编造匹配。',
    '',
    '<available_skills>',
  ];
  for (const entry of items) {
    const routing = entry.routing ? Object.fromEntries(Object.entries(entry.routing).map(([key, value]) =>
      [key, Array.isArray(value) ? value.slice(0, 2).map(text => String(text).slice(0, 60)) : typeof value === 'string' ? value.slice(0, 120) : value])) : undefined;
    const item = { ...entry, routing: routing && { ...routing, preview: true } };
    const block = ['  <skill>', `    <id>${escapeXml(item.pin.skillId)}</id>`, `    <name>${escapeXml(item.name)}</name>`,
      `    <description>${escapeXml(item.description)}</description>`,
      ...(item.routing ? [`    <routing>${escapeXml(JSON.stringify(item.routing))}</routing>`] : []),
      ...(item.routingError ? [`    <unavailable>${escapeXml(item.routingError)}</unavailable>`] : []), '  </skill>'];
    if ([...lines, ...block, '</available_skills>'].join('\n').length > SKILL_CATALOG_CHARACTER_LIMIT) break;
    lines.push(...block);
  }
  lines.push('</available_skills>');
  return lines.join('\n');
}

// Refresh favorites per request and fail closed instead of exposing stale permissions.
export function createSkillCatalogSection({ readCatalog, cache = {} }) {
  if (typeof readCatalog !== 'function') throw fail('skill_service_unavailable');
  return section('vetra_skill_catalog', async (_input, context) => {
    try {
      cache.items = normalizeSkillCatalog(await readCatalog(context?.signal));
      cache.text = formatSkillCatalog(cache.items);
    } catch (error) {
      cache.items = [];
      cache.text = undefined;
      console.error(`agent-host: 技能目录读取失败 ${error?.reason || error?.message || error}`);
      throw error;
    }
    return cache.text;
  });
}

export const SKILL_LOAD_PARAMETERS = {
  type: 'object',
  properties: { id: { type: 'string', description: '技能目录里的 id' }, reason: { type: 'string', description: '与当前目标、交付物匹配的简短理由' } },
  required: ['id'],
  additionalProperties: false,
};

// Shared Go skill_file operations remain the sole tool execution path, so their
// scope, budget, logs, cancellation and Durable safe replay are unchanged.
export async function readPinnedSkillFile({ pins, pin, path, readFile, signal }) {
  if (!normalizeSkillPins(pins).some((selected) => sameSkillPin(selected, pin))) throw fail('skill_not_selected');
  if (typeof path !== 'string' || path.startsWith('/') || path.includes('\\') || path.split('/').some((part) => !part || part === '.' || part === '..')) throw fail('invalid_skill_path');
  const result = await readFile(pin, path, signal);
  if (!sameSkillPin(result?.pin, pin) || result?.file?.path !== path || typeof result.content !== 'string' || result.executionSupported !== false) throw fail('skill_file_unavailable');
  return result;
}

export { checkResource as checkSkillResource };
