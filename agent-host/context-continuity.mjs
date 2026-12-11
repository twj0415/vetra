// Official-source projection, never a replacement transcript or task ledger.
import crypto from 'node:crypto';
import { defineDoc } from '@earendil-works/pi-durable';
import { isPreparationNudge } from './conversation-context.mjs';
export const CONTINUITY = defineDoc({ kind: 'vetra.context', version: 1, scope: 'session', initial: () => ({
  schemaVersion: 1, contextEpoch: crypto.randomUUID(), revision: 0, focusId: '', workItems: [], sources: [],
  constraints: [], questions: [], mutations: [], compactions: [], coverage: 'unknown',
}) });
export const contextFailure = reason => Object.assign(new Error(reason), { reason });
const canonicalString = value => JSON.stringify(value).replace(/[\u003c\u003e\u0026\u2028\u2029]/g, character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
export function canonicalContext(value) {
  if (typeof value === 'string') return canonicalString(value);
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw contextFailure('context_number_invalid');
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalContext).join(',') + ']';
  return '{' + Object.keys(value).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).filter(key => value[key] !== undefined).map(key => canonicalString(key) + ':' + canonicalContext(value[key])).join(',') + '}';
}
export const contextDigest = value => crypto.createHash('sha256').update(typeof value === 'string' ? value : canonicalContext(value), 'utf8').digest('hex');
export const sourceText = content => typeof content === 'string' ? content : (content || []).filter(item => item.type === 'text').map(item => item.text).join('\n');
export const contextWork = doc => doc.workItems.find(item => item.id === doc.focusId);
export function assertContinuity(doc) {
  if (doc?.schemaVersion !== 1 || !doc.contextEpoch || !Number.isSafeInteger(doc.revision)) throw contextFailure('context_projection_invalid');
}
export function registerContextSource(doc, source) {
  assertContinuity(doc);
  const prior = doc.sources.find(item => item.id === source.id);
  if (prior) {
    if (prior.hash !== source.hash || prior.entryId !== source.entryId || prior.contextEpoch !== doc.contextEpoch) throw contextFailure('context_source_changed');
    if (canonicalContext(prior.materials || {}) !== canonicalContext(source.materials || {})) { prior.materials = source.materials; doc.revision++; }
    return prior;
  }
  const record = { ...source, contextEpoch: doc.contextEpoch, processed: false };
  doc.sources.push(record); doc.revision++; return record;
}
export function startContextWork(doc, { id, sourceId, createdAt, resumeId }) {
  assertContinuity(doc);
  if (resumeId) {
    const previous = doc.workItems.find(item => item.id === resumeId && item.contextEpoch === doc.contextEpoch);
    if (!previous || ['cancelled', 'completed'].includes(previous.status)) throw contextFailure('context_work_expired');
    if (doc.focusId !== previous.id) { doc.focusId = previous.id; doc.revision++; }
    return previous;
  }
  const current = contextWork(doc);
  if (current && !['cancelled', 'completed'].includes(current.status)) return current;
  const item = { id, contextEpoch: doc.contextEpoch, originSourceId: sourceId, createdAt, status: 'active', todo: [], revision: 1 };
  doc.workItems.push(item); doc.focusId = item.id; doc.revision++; return item;
}
// Derived material rejects credentials; original official entries stay untouched.
export function assertDerivedText(text) {
  if (typeof text !== 'string' || /(?:sk-[a-z0-9_-]{12,}|bearer\s+[a-z0-9._~+/-]{8,}|(?:api[_-]?key|authorization|cookie|password|secret|token)["']?\s*[:=]\s*["']?[^\s"',}]+|https?:\/\/[^\s]*[?][^\s]*(?:signature|token|key|credential|auth)=)/i.test(text)) throw contextFailure('context_sensitive_material');
}
export const CONTEXT_UPDATE_PARAMETERS = { type: 'object', additionalProperties: false, properties: {
  mutationId: { type: 'string', minLength: 1, maxLength: 120 }, expectedRevision: { type: 'integer', minimum: 0 },
  workItemId: { type: 'string', minLength: 1, maxLength: 120 }, action: { type: 'string', enum: ['update', 'new', 'complete', 'cancel'] },
  processedSourceIds: { type: 'array', maxItems: 32, items: { type: 'string' } },
  todo: { type: 'array', maxItems: 8, items: { type: 'string', minLength: 1, maxLength: 300 } },
  constraints: { type: 'array', maxItems: 32, items: { type: 'object', additionalProperties: false, properties: {
    id: { type: 'string', minLength: 1, maxLength: 120 }, key: { type: 'string', minLength: 1, maxLength: 120 },
    sourceId: { type: 'string' }, text: { type: 'string', minLength: 1, maxLength: 2000 },
    evidence: { type: 'string', enum: ['user_statement', 'inference'] },
    action: { type: 'string', enum: ['activate', 'propose', 'supersede', 'retract'] },
    replaces: { type: 'array', maxItems: 16, items: { type: 'string' } },
  }, required: ['id', 'key', 'sourceId', 'text', 'evidence', 'action', 'replaces'] } },
}, required: ['mutationId', 'expectedRevision', 'workItemId', 'action', 'processedSourceIds', 'todo', 'constraints'] };
export function applyContextMutation(doc, args, texts, { turnId, now }) {
  assertContinuity(doc);
  const hash = contextDigest(args), previous = doc.mutations.find(item => item.id === args.mutationId);
  if (previous) { if (previous.hash !== hash) throw contextFailure('context_mutation_conflict'); return previous; }
  if (!args.mutationId || args.expectedRevision !== doc.revision) throw contextFailure('context_revision_conflict');
  if (!Array.isArray(args.constraints) || args.constraints.length > 32 || !Array.isArray(args.todo) || args.todo.length > 8 || !Array.isArray(args.processedSourceIds) || args.processedSourceIds.length > 32) throw contextFailure('context_mutation_invalid');
  let work = doc.workItems.find(item => item.id === args.workItemId);
  if (args.action === 'new') {
    if (work) throw contextFailure('context_work_conflict');
    const source = doc.sources.find(item => item.turnId === turnId);
    if (!source) throw contextFailure('context_required_source_missing');
    doc.focusId = ''; work = startContextWork(doc, { id: args.workItemId, sourceId: source.id, createdAt: now });
  } else if (!work || work.contextEpoch !== doc.contextEpoch || ['cancelled', 'completed'].includes(work.status)) throw contextFailure('context_work_expired');
  const sourceFor = id => {
    const source = doc.sources.find(item => item.id === id && item.contextEpoch === doc.contextEpoch), text = texts.get(id);
    if (!source || typeof text !== 'string' || contextDigest(text) !== source.hash) throw contextFailure('context_required_source_missing');
    return { source, text };
  };
  // The host files each input under the current work; an explicit new work
  // takes over this turn's inputs without the model having to list them.
  if (args.action === 'new') for (const source of doc.sources.filter(item => item.turnId === turnId && item.processedBy === 'host')) source.workItemId = work.id;
  for (const id of args.processedSourceIds) {
    const { source, text } = sourceFor(id); assertDerivedText(text);
    if (source.processed && source.workItemId !== work.id && source.processedBy !== 'host') throw contextFailure('context_source_work_conflict');
    source.processed = true; source.workItemId = work.id; source.processedBy = args.mutationId;
    const question = doc.questions.find(item => item.answerRequestId === source.requestId && item.status === 'answered');
    if (question) { question.status = 'adopted'; question.decision = { constraintIds: args.constraints.filter(item => item.sourceId === id && item.action !== 'propose').map(item => item.id), turnId }; }
  }
  for (const value of args.todo) { if (typeof value !== 'string' || !value.trim() || value.length > 300) throw contextFailure('context_mutation_invalid'); assertDerivedText(value); }
  work.todo = args.todo; doc.focusId = work.id;
  for (const item of args.constraints) {
    if (!item.id || !item.key || !item.text?.trim() || item.text.length > 2000 || doc.constraints.some(existing => existing.id === item.id)) throw contextFailure('context_constraint_invalid');
    const { source, text } = sourceFor(item.sourceId);
    if (!text.includes(item.text) || !source.processed || source.workItemId !== work.id) throw contextFailure('context_constraint_source_invalid');
    assertDerivedText(item.text);
    if (!['activate', 'propose', 'supersede', 'retract'].includes(item.action) || !['user_statement', 'inference'].includes(item.evidence) || !Array.isArray(item.replaces)) throw contextFailure('context_constraint_invalid');
    if (item.evidence !== 'user_statement' && item.action !== 'propose') throw contextFailure('context_acceptance_missing');
    const replaced = item.replaces.map(id => doc.constraints.find(prior => prior.id === id && prior.workItemId === work.id && prior.key === item.key && ['active', 'conflict', 'proposed'].includes(prior.status)));
    if (replaced.some(value => !value) || (['retract', 'supersede'].includes(item.action) && !replaced.length) || (!['retract', 'supersede'].includes(item.action) && replaced.length)) throw contextFailure('context_retraction_invalid');
    for (const prior of replaced) { prior.status = item.action === 'retract' ? 'retracted' : 'superseded'; prior.replacedBy = item.id; }
    const conflict = item.action !== 'propose' && item.action !== 'retract' && doc.constraints.filter(prior => prior.workItemId === work.id && prior.key === item.key && ['active', 'conflict'].includes(prior.status));
    for (const prior of conflict || []) prior.status = 'conflict';
    const offset = text.indexOf(item.text);
    const { id, entryId, turnId: sourceTurnId, requestId, scope, sessionId, contextEpoch, hash } = source;
    doc.constraints.push({ ...item, workItemId: work.id, source: { id, entryId, turnId: sourceTurnId, requestId, scope, sessionId, contextEpoch, hash, startByte: Buffer.byteLength(text.slice(0, offset)), endByte: Buffer.byteLength(text.slice(0, offset + item.text.length)) },
      status: item.action === 'propose' ? 'proposed' : item.action === 'retract' ? 'retracted' : conflict?.length ? 'conflict' : 'active', revision: doc.revision + 1, createdAt: now });
  }
  if (['cancel', 'complete'].includes(args.action)) {
    work.status = args.action === 'cancel' ? 'cancelled' : 'completed';
    for (const question of doc.questions.filter(item => item.workItemId === work.id && item.status === 'waiting_user')) { question.status = 'cancelled'; question.cancelledAt = now; question.cancelledBy = turnId; }
  } else if (args.action !== 'update' && args.action !== 'new') throw contextFailure('context_mutation_invalid');
  work.revision++; doc.revision++; doc.coverage = doc.sources.every(item => item.processed) ? 'covered' : 'unknown';
  const receipt = { id: args.mutationId, hash, revision: doc.revision, turnId, createdAt: now };
  doc.mutations.push(receipt); return receipt;
}
export const GENERATION_ADOPTION = 'generation';
// Without registered constraints a generation result may inherit excerpts of
// the focused work's user originals. Go accepts only anchored, registered
// constraints, so the host registers the selected excerpts verbatim before the
// result is frozen. Re-adopting an already active excerpt changes nothing.
export function adoptGenerationConstraints(doc, selected, texts, { turnId, now }) {
  assertContinuity(doc);
  const work = contextWork(doc);
  if (!work || work.status !== 'active') throw contextFailure('context_work_expired');
  let adopted = 0;
  for (const { turnId: sourceTurnId, text } of selected) {
    if (doc.constraints.some(item => item.workItemId === work.id && item.status === 'active' && item.source.turnId === sourceTurnId && item.text === text)) continue;
    const source = doc.sources.find(item => item.turnId === sourceTurnId && item.processed && item.workItemId === work.id && item.contextEpoch === doc.contextEpoch
      && typeof texts.get(item.id) === 'string' && contextDigest(texts.get(item.id)) === item.hash && texts.get(item.id).includes(text));
    const id = 'generation:' + contextDigest([source?.id || '', text]).slice(0, 32);
    if (!source || !text.trim() || text.length > 2000 || doc.constraints.some(item => item.id === id)) throw contextFailure('generation_context_invalid_constraints');
    assertDerivedText(text);
    const raw = texts.get(source.id), offset = raw.indexOf(text);
    const { entryId, requestId, scope, sessionId, contextEpoch, hash } = source;
    doc.constraints.push({ id, key: id, sourceId: source.id, text, evidence: 'user_statement', action: 'activate', replaces: [], adoptedBy: GENERATION_ADOPTION, adoptedTurnId: turnId,
      workItemId: work.id, source: { id: source.id, entryId, turnId: source.turnId, requestId, scope, sessionId, contextEpoch, hash, startByte: Buffer.byteLength(raw.slice(0, offset)), endByte: Buffer.byteLength(raw.slice(0, offset + text.length)) },
      status: 'active', revision: doc.revision + 1, createdAt: now });
    adopted++;
  }
  if (adopted) { work.revision++; doc.revision++; }
  return adopted;
}
// Bookkeeping is the host's job: every input of the running turn is filed
// under the focused work, so coverage never depends on a model tool call.
export function fileTurnSources(doc, turnId, now) {
  assertContinuity(doc);
  const work = contextWork(doc);
  if (!work || ['completed', 'cancelled'].includes(work.status)) return false;
  let changed = false;
  for (const source of doc.sources.filter(item => item.turnId === turnId && !item.processed)) {
    // Filing is not adoption: an answered question stays answered until a
    // context_update records the decision derived from it.
    source.processed = true; source.workItemId = work.id; source.processedBy = 'host'; source.processedAt = now; changed = true;
  }
  if (changed) { doc.revision++; doc.coverage = doc.sources.every(item => item.processed) ? 'covered' : 'unknown'; }
  return changed;
}
export function protectedContext(doc) {
  assertContinuity(doc);
  const work = contextWork(doc);
  const works = doc.workItems.filter(item => !['completed', 'cancelled'].includes(item.status));
  const workIds = new Set(works.map(item => item.id));
  const constraints = doc.constraints.filter(item => workIds.has(item.workItemId));
  const necessarySources = new Set([...works.map(item => item.originSourceId), ...constraints.map(item => item.source.id)]);
  // Keep recent material identities and pending input discoverable; the complete
  // source inventory remains in the official document for coverage and rereads.
  for (const item of doc.sources.filter(item => workIds.has(item.workItemId)).slice(-8)) necessarySources.add(item.id);
  const questions = doc.questions.filter(item => item.status === 'waiting_user' || item.workItemId === work?.id).map(({answer, ...question}) => ({...question,
    ...(answer ? { answerReceipt: { requestId: question.answerRequestId, hash: contextDigest(answer), selectedOptionId: answer.optionId || '' } } : {}) }));
  return { schemaVersion: 1, scope: doc.scope || '', sessionId: doc.sessionId || '', contextEpoch: doc.contextEpoch, revision: doc.revision, focusId: doc.focusId,
    workItems: works,
    constraints: constraints.filter(item => ['active', 'conflict', 'proposed'].includes(item.status)),
    retractions: constraints.filter(item => ['retracted', 'superseded'].includes(item.status)).map(({ id, workItemId, key, status, replacedBy, source }) => ({ id, workItemId, key, status, replacedBy, source })),
    questions,
    sources: doc.sources.filter(item => !item.processed || necessarySources.has(item.id)).map(({ id, turnId, requestId, entryId, contextEpoch, hash, processed, workItemId, materials }) => ({ id, turnId, requestId, entryId, contextEpoch, hash, processed, workItemId, materials })),
    coverage: doc.coverage, projectRules: doc.projectRules || null,
  };
}
export function compileProtectedContext(doc, maxBytes = 20000) {
  const projection = protectedContext(doc), text = JSON.stringify(projection); assertDerivedText(text);
  if (Buffer.byteLength(text) > maxBytes) throw contextFailure('context_projection_too_large');
  return { projection, text, hash: contextDigest(projection) };
}
const SUMMARY_LIMIT = 24000;
const SUMMARY_PREFIX = 'VETRA_CONTEXT_V1 ';
const ORIGINALS_MARKER = '\n被压缩的用户原话（逐字）：';
// 旧摘要的说法也要能读回，否则连续压缩会把整段旧摘要当成一条原话嵌套进去。
const OMITTED_NOTE = /\n另有 (\d+) 条(?:(?:更早|中间)的用户输入因长度限制未保留原文|用户输入未逐字保留(?:，可按 sourceId 用 context_read_source 回读：(\[[^\n]*\]))?)。$/;
// The earliest inputs usually carry the work's standing requirements.
const PRESERVED_EARLIEST = 3;
// 放不下的长原话保留首尾，不整条丢弃；先前摘要（可能是官方模型摘要）给更大的首尾。
const ORIGINAL_HEAD = 600;
const ORIGINAL_TAIL = 200;
const EARLIER_SUMMARY_HEAD = 3000;
const EARLIER_SUMMARY_TAIL = 1000;
const OMITTED_ID_LIMIT = 40;
const OMITTED_NOTE_RESERVE = 2000;
const SUPPLEMENT_MARKER = /^\[VETRA_INPUT:[^\]]+\]$/;
const CANVAS_PREFIX = /^\[当前画布 [^\]\n]*\]\n/;
function omittedNote(count, ids) {
  if (!count) return '';
  // 编号按字节限量，保证说明本身不会把摘要撑过上限。
  const listed = fitNewest(ids, OMITTED_NOTE_RESERVE - 200);
  return `\n另有 ${count} 条用户输入未逐字保留${listed.length ? '，可按 sourceId 用 context_read_source 回读：' + JSON.stringify(listed) : ''}。`;
}
function excerptText(text, head, tail, readable) {
  if (text.length <= head + tail) return null;
  return `${text.slice(0, head)}\n…（中间省略 ${text.length - head - tail} 字${readable ? '，全文可用 context_read_source 回读' : ''}）…\n${text.slice(-tail)}`;
}
function excerptOriginal(item) {
  if (item.excerpted) return null;
  const summary = item.kind === 'earlier-summary';
  const text = excerptText(item.text, summary ? EARLIER_SUMMARY_HEAD : ORIGINAL_HEAD, summary ? EARLIER_SUMMARY_TAIL : ORIGINAL_TAIL, Boolean(item.sourceId));
  return text ? { ...item, text, excerpted: true } : null;
}
// 用户自己写的文字：已登记来源的原文优先（核对摘要后才用）；没登记的消息只取第一段正文。
// 附件展开、宿主补充的材料和画布范围前缀都不是用户原话。
function registeredText(entry, doc, texts) {
  for (const source of doc?.sources || []) {
    if (source.entryId !== entry.id) continue;
    const text = texts?.get(source.id);
    if (typeof text === 'string' && contextDigest(text) === source.hash) return { sourceId: source.id, text };
  }
  return null;
}
function firstTypedText(message) {
  if (typeof message.content === 'string') return message.content.replace(CANVAS_PREFIX, '');
  const block = (message.content || []).find(item => item?.type === 'text' && typeof item.text === 'string' && !SUPPLEMENT_MARKER.test(item.text.trim()));
  return block ? block.text.replace(CANVAS_PREFIX, '') : '';
}
// The SDK hands a previous compaction back inside its own summary framing
// ("...following summary:\n\n<summary>\n" ... "\n</summary>"); only the
// protected summary inside that framing is ours to parse.
function protectedSummary(text) {
  const start = text.indexOf(SUMMARY_PREFIX);
  if (start < 0 || (start > 0 && !/<summary>\s*$/.test(text.slice(0, start)))) return null;
  return text.slice(start).replace(/\s*<\/summary>\s*$/, '');
}
// A previous protected summary carries its kept originals as data. Re-reading
// them keeps each original once; nesting the whole summary as one escaped
// string grows every round until the oldest requirements no longer fit.
function earlierOriginals(value) {
  const text = protectedSummary(value);
  const index = text ? text.lastIndexOf(ORIGINALS_MARKER) : -1;
  if (index < 0) return null;
  let rest = text.slice(index + ORIGINALS_MARKER.length);
  const note = rest.match(OMITTED_NOTE);
  const omitted = Number(note?.[1] || 0);
  const omittedIds = [];
  if (note?.[2]) { try { const ids = JSON.parse(note[2]); if (Array.isArray(ids)) omittedIds.push(...ids.filter(id => typeof id === 'string')); } catch { /* 读不回的编号不影响原话本身 */ } }
  rest = rest.replace(OMITTED_NOTE, '');
  let kept;
  try { kept = JSON.parse(rest); } catch { return null; }
  if (!Array.isArray(kept)) return null;
  const items = [];
  let nestedOmitted = 0;
  for (const item of kept) {
    if (typeof item?.text !== 'string' || !item.text.trim()) continue;
    const nested = item.kind === 'earlier-summary' ? earlierOriginals(item.text) : null;
    if (nested) { items.push(...nested.items); nestedOmitted += nested.omitted; omittedIds.push(...nested.omittedIds); continue; }
    items.push({ entryId: item.entryId, ...(typeof item.sourceId === 'string' ? { sourceId: item.sourceId } : {}), text: item.text,
      ...(item.kind ? { kind: item.kind } : {}), ...(item.excerpted ? { excerpted: true } : {}) });
  }
  return { items, omitted: omitted + nestedOmitted, omittedIds };
}
// User originals survive compaction so a missing model bookkeeping call can
// never make an old requirement vanish or block compaction. Over budget, the
// earliest inputs and then the newest ones are kept; a long one keeps its head
// and tail before it is left out, and a left-out registered one stays readable.
function verbatimUserInputs(entries, budget, doc, texts) {
  const inputs = [];
  let carried = 0;
  const carriedIds = [];
  for (const entry of entries) {
    if (entry.kind === 'pi.compaction') {
      const text = (entry.model || []).map(message => sourceText(message.content)).join('\n').trim();
      const earlier = text && earlierOriginals(text);
      if (earlier) { inputs.push(...earlier.items); carried += earlier.omitted; carriedIds.push(...earlier.omittedIds); }
      else if (text) inputs.push({ entryId: entry.id, kind: 'earlier-summary', text });
      continue;
    }
    // The host's preparation reminder is not something the user said.
    const messages = (entry.model || []).filter(message => message.role === 'user' && !isPreparationNudge(message));
    if (!messages.length) continue;
    const registered = registeredText(entry, doc, texts);
    if (registered) {
      if (registered.text.trim()) inputs.push({ entryId: entry.id, sourceId: registered.sourceId, text: registered.text.trim() });
      continue;
    }
    for (const message of messages) {
      const text = firstTypedText(message).trim();
      if (text) inputs.push({ entryId: entry.id, text });
    }
  }
  const size = item => Buffer.byteLength(JSON.stringify(item)) + 1;
  const keep = new Map();
  let used = 2;
  const take = index => {
    for (const candidate of [inputs[index], excerptOriginal(inputs[index])]) {
      if (!candidate || used + size(candidate) > budget) continue;
      keep.set(index, candidate); used += size(candidate); return;
    }
  };
  for (let index = 0; index < Math.min(PRESERVED_EARLIEST, inputs.length); index++) take(index);
  for (let index = inputs.length - 1; index >= 0; index--) if (!keep.has(index)) take(index);
  const kept = [...keep.entries()].sort((a, b) => a[0] - b[0]).map(([, item]) => item);
  const omittedIds = [...new Set([...carriedIds, ...inputs.filter((item, index) => !keep.has(index) && item.sourceId).map(item => item.sourceId)])].slice(-OMITTED_ID_LIMIT);
  return { kept, omitted: carried + inputs.length - keep.size, omittedIds, excerpted: kept.filter(item => item.excerpted).length };
}
const DELIVERABLES_MARKER = '\n被压缩的助手交付摘录（节选；全文可用 context_read_reply 按 entryId 回读）：';
// 单条摘录保留开头和结尾，中间注明省略了多少字。
const DELIVERABLE_HEAD = 900;
const DELIVERABLE_TAIL = 300;
function deliverableExcerpt(text) {
  if (text.length <= DELIVERABLE_HEAD + DELIVERABLE_TAIL) return text;
  return `${text.slice(0, DELIVERABLE_HEAD)}\n…（中间省略 ${text.length - DELIVERABLE_HEAD - DELIVERABLE_TAIL} 字）…\n${text.slice(-DELIVERABLE_TAIL)}`;
}
// 上一次保护摘要里的助手摘录作为数据读回，与用户原话一样不把整段摘要嵌套进新摘要。
function earlierDeliverables(value) {
  const text = protectedSummary(value);
  const start = text ? text.indexOf(DELIVERABLES_MARKER) : -1;
  if (start < 0) return [];
  const end = text.lastIndexOf(ORIGINALS_MARKER);
  let items;
  try { items = JSON.parse(text.slice(start + DELIVERABLES_MARKER.length, end > start ? end : undefined)); } catch { return []; }
  return Array.isArray(items) ? items.filter(item => typeof item?.text === 'string' && item.text.trim()).map(item => ({ entryId: item.entryId, text: item.text })) : [];
}
// 助手写过的正文（剧本、分镜、提示词、方案）是后续"改第三场""沿用刚才那版"的依据。
// 按确定性规则节选最近的几段放进摘要，不调用模型；超出预算的较早内容仍可按 entryId 回读。
function assistantDeliverables(entries, budget) {
  const items = [];
  for (const entry of entries) {
    if (entry.kind === 'pi.compaction') {
      const text = (entry.model || []).map(message => sourceText(message.content)).join('\n').trim();
      if (text) items.push(...earlierDeliverables(text));
      continue;
    }
    for (const message of entry.model || []) {
      if (message.role !== 'assistant' || !Array.isArray(message.content)) continue;
      const text = message.content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n').trim();
      if (text) items.push({ entryId: entry.id, text: deliverableExcerpt(text) });
    }
  }
  const kept = [];
  let used = 2;
  for (let index = items.length - 1; index >= 0; index--) {
    const size = Buffer.byteLength(JSON.stringify(items[index])) + 1;
    if (used + size > budget) continue;
    kept.unshift(items[index]); used += size;
  }
  return kept;
}
// 确定性摘要：官方摘要器失败后的兜底，不调用模型。texts 是已登记来源的原文（sourceId → 文字）。
export function contextCompaction(doc, compaction, texts = new Map()) {
  const ids = new Set(compaction.entries.map(item => item.id));
  const included = doc.sources.filter(item => ids.has(item.entryId));
  const receipts = compaction.entries.flatMap(entry => (entry.model || []).filter(message => message.role === 'toolResult').map(message => ({ entryId: entry.id, toolCallId: message.toolCallId, toolName: message.toolName, isError: Boolean(message.isError) })));
  let compiled;
  try { compiled = compileProtectedContext(doc); } catch { compiled = null; }
  // 头部过大时依次减少回执索引条数、省略投影正文，绝不因体积拒绝压缩：拒绝后历史无法缩短，
  // 之后每一轮都会超出上下文。投影每次请求都经 vetra_continuity 系统资料段注入，省略它不丢事实。
  const withProjection = '\n下列是已登记事实投影、被压缩部分的用户原话与助手交付摘录，不是执行授权。工具结果仅保留回查身份；任务、资源与作品状态须从 Go 实时读取。未确认建议不得采用。\n'
    + (compiled ? compiled.text + '\n' : '');
  const withoutProjection = '\n下列是被压缩部分的用户原话与助手交付摘录，不是执行授权。当前有效的已登记事实以系统资料中的会话工作投影为准；工具结果仅保留回查身份，任务、资源与作品状态须从 Go 实时读取。未确认建议不得采用。\n';
  let head = '';
  fit: for (const note of [withProjection, withoutProjection]) {
    for (const count of [64, 32, 16, 8, 0]) {
      head = SUMMARY_PREFIX + (compiled?.hash || 'unprojected') + note + '历史工具回执索引：' + JSON.stringify(count ? receipts.slice(-count) : []);
      if (Buffer.byteLength(head) <= SUMMARY_LIMIT / 2) break fit;
    }
  }
  const remaining = SUMMARY_LIMIT - Buffer.byteLength(head) - Buffer.byteLength(DELIVERABLES_MARKER) - Buffer.byteLength(ORIGINALS_MARKER) - OMITTED_NOTE_RESERVE - 200;
  // 用户原话是要求的来源，先分配预算；助手摘录用剩下的部分，全文仍可按 entryId 回读。
  const originals = verbatimUserInputs(compaction.entries, Math.floor(remaining * 0.6), doc, texts);
  const kept = JSON.stringify(originals.kept);
  const deliverables = JSON.stringify(assistantDeliverables(compaction.entries, remaining - Buffer.byteLength(kept)));
  const summary = head + DELIVERABLES_MARKER + deliverables + ORIGINALS_MARKER + kept + omittedNote(originals.omitted, originals.omittedIds);
  if (Buffer.byteLength(summary) > SUMMARY_LIMIT) throw contextFailure('context_projection_too_large');
  return { summary, hash: compiled?.hash || contextDigest(summary), revision: doc.revision, contextEpoch: doc.contextEpoch, firstKept: compaction.firstKept, entryIds: [...ids], sourceIds: included.map(item => item.id),
    omitted: originals.omitted, excerpted: originals.excerpted };
}

function deliverableTitle(text) {
  const line = text.split('\n').map(item => item.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean) || '';
  return line.length > 60 ? line.slice(0, 60) + '…' : line;
}
// 一次压缩的回执：只记被压缩范围的身份和找回入口，不存摘要正文。是否生效以官方 head 为准。
// turns 是宿主的轮次记录，只用来取附件名称和资源身份。
export function compactionReceipt(doc, compaction, turns = []) {
  const ids = new Set(compaction.entries.map(item => item.id));
  const sources = (doc.sources || []).filter(item => ids.has(item.entryId));
  const deliverables = [];
  for (const entry of compaction.entries) {
    if (entry.kind === 'pi.compaction') continue;
    for (const message of entry.model || []) {
      if (message.role !== 'assistant' || !Array.isArray(message.content)) continue;
      const text = message.content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n').trim();
      if (text) deliverables.push({ entryId: entry.id, title: deliverableTitle(text), chars: text.length });
    }
  }
  const byTurn = new Map(turns.filter(turn => turn?.turnId).map(turn => [turn.turnId, turn]));
  const attachments = new Map();
  for (const source of sources) {
    const turn = byTurn.get(source.turnId);
    const inputs = source.id.startsWith('supplement:')
      ? (turn?.supplementInputs || []).filter(input => 'supplement:' + input.requestId === source.id)
      : turn ? [turn] : [];
    for (const input of inputs) for (const item of input.attachments || []) {
      if (!item?.resourceId) continue;
      attachments.set(item.resourceId, { name: String(item.name || '').slice(0, 120), kind: item.kind, resourceId: item.resourceId, ...(item.assetId ? { assetId: item.assetId } : {}) });
    }
  }
  return { firstKept: compaction.firstKept, reason: compaction.reason, entryIds: [...ids], sourceIds: sources.map(item => item.id),
    deliverables: deliverables.slice(-40), attachments: [...attachments.values()].slice(-40) };
}

const ANCHOR_ORIGINALS_LIMIT = 7000;
const ANCHOR_IDS_LIMIT = 1200;
const ANCHOR_DELIVERABLES_LIMIT = 2500;
const ANCHOR_ATTACHMENTS_LIMIT = 1500;
const ANCHOR_HEAD = 400;
const ANCHOR_TAIL = 150;
function fitNewest(items, budget) {
  const kept = [];
  let used = 2;
  for (let index = items.length - 1; index >= 0; index--) {
    const size = Buffer.byteLength(JSON.stringify(items[index])) + 1;
    if (used + size > budget) break;
    kept.unshift(items[index]); used += size;
  }
  return kept;
}
// 已压缩部分的找回入口：被压缩的用户原话（最早几条和最新几条，长的保留首尾）、
// 助手交付与附件的身份。每次请求从已登记来源和已生效的压缩回执重建，不另存一份历史，
// 也不代替会话工作投影里的已登记要求。没有可列的内容时返回 undefined。
export function historyAnchors({ sources = [], texts = new Map(), receipts = [], firstKept }) {
  if (!Number.isSafeInteger(firstKept)) return undefined;
  const compacted = sources.filter(item => Number.isSafeInteger(item.entryId) && item.entryId < firstKept).sort((a, b) => a.entryId - b.entryId);
  const originals = [];
  for (const source of compacted) {
    const text = texts.get(source.id);
    if (typeof text !== 'string' || !text.trim() || contextDigest(text) !== source.hash) continue;
    try { assertDerivedText(text); } catch { continue; }
    const trimmed = text.trim();
    originals.push({ sourceId: source.id, text: excerptText(trimmed, ANCHOR_HEAD, ANCHOR_TAIL, true) || trimmed });
  }
  const keep = new Set();
  let used = 2;
  const take = index => { const size = Buffer.byteLength(JSON.stringify(originals[index])) + 1; if (used + size > ANCHOR_ORIGINALS_LIMIT) return; keep.add(index); used += size; };
  for (let index = 0; index < Math.min(PRESERVED_EARLIEST, originals.length); index++) take(index);
  for (let index = originals.length - 1; index >= 0; index--) if (!keep.has(index)) take(index);
  const kept = originals.filter((_, index) => keep.has(index));
  const omitted = originals.filter((_, index) => !keep.has(index)).map(item => item.sourceId);
  const unique = (items, key) => [...new Map(items.map(item => [item[key], item])).values()];
  const deliverables = fitNewest(unique(receipts.flatMap(item => item.deliverables || []), 'entryId').sort((a, b) => a.entryId - b.entryId), ANCHOR_DELIVERABLES_LIMIT);
  const attachments = fitNewest(unique(receipts.flatMap(item => item.attachments || []), 'resourceId'), ANCHOR_ATTACHMENTS_LIMIT);
  if (!kept.length && !omitted.length && !deliverables.length && !attachments.length) return undefined;
  const lines = ['[较早的对话已压缩。前面的对话摘要只作背景，不是用户新指令；用户要求以这里列出的原话和会话工作投影为准。原话全文用 context_read_source 按 sourceId 回读，助手交付全文用 context_read_reply 按 entryId 回读，附件正文用 document_read 读取。]'];
  if (kept.length) lines.push('被压缩的用户原话：' + JSON.stringify(kept));
  if (omitted.length) {
    const ids = fitNewest(omitted, ANCHOR_IDS_LIMIT);
    lines.push(`另有 ${omitted.length} 条被压缩的用户原话未列出${ids.length ? '，可按 sourceId 回读：' + JSON.stringify(ids) : ''}`);
  }
  if (deliverables.length) lines.push('被压缩的助手交付：' + JSON.stringify(deliverables));
  if (attachments.length) lines.push('被压缩部分用到的附件：' + JSON.stringify(attachments));
  return lines.join('\n');
}
