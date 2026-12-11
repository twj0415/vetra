#!/usr/bin/env node
// Runs the creation-agent scenarios against a real model through the official
// Durable store. Calls the configured provider and may incur cost: run manually.
//
//   VETRA_EVAL_API=openai-completions VETRA_EVAL_BASE_URL=https://.../v1 \
//   VETRA_EVAL_API_KEY=... VETRA_EVAL_MODEL=... node agent-host/evals/creation/run.mjs [--only id,id] [--repeat 3]
//
// Output: a summary table on stdout and a JSON report under .local/evals/.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { createModels } from '@earendil-works/pi-ai/models';
import { createDurableSessionStore, durableRetryInput } from '../../durable-session-owner.mjs';
import { generatedWorkAttachments, preparationMaterials } from '../../conversation-context.mjs';
import { providerRegistration } from '../../canvas-turn.mjs';
import { withToolParameterMode } from '../../tool-parameter-mode.mjs';
import { SCENARIOS } from './scenarios.mjs';
import { scoreTurn } from './score.mjs';

const env = name => (process.env[name] || '').trim();
const config = { api: env('VETRA_EVAL_API') || 'openai-completions', baseUrl: env('VETRA_EVAL_BASE_URL').replace(/\/+$/, ''),
  apiKey: env('VETRA_EVAL_API_KEY'), model: env('VETRA_EVAL_MODEL'), contextWindow: Number(env('VETRA_EVAL_CONTEXT_WINDOW')) || 128000,
  maxTokens: Number(env('VETRA_EVAL_MAX_TOKENS')) || 8192, toolParameterMode: env('VETRA_EVAL_TOOL_MODE') || 'strict' };
const args = process.argv.slice(2);
const option = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const only = new Set((option('--only') || '').split(',').filter(Boolean));
const repeat = Math.max(1, Number(option('--repeat')) || 1);
if (!config.baseUrl || !config.apiKey || !config.model) {
  console.error('需要 VETRA_EVAL_BASE_URL、VETRA_EVAL_API_KEY、VETRA_EVAL_MODEL；可选 VETRA_EVAL_API（默认 openai-completions）。');
  process.exit(2);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let requests = 0;
// A turn marked failUpstream gets a synthetic 503 for every model request, so
// the following turns show how the model treats an input that was never answered.
let failUpstream = false;
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
  if (!url.startsWith(config.baseUrl)) return realFetch(input, init);
  requests++;
  if (failUpstream) return Promise.resolve(new Response(JSON.stringify({ error: { message: 'eval injected upstream failure', type: 'server_error' } }), { status: 503, headers: { 'content-type': 'application/json' } }));
  return realFetch(input, init);
};

// A scenario may shrink the window and compaction thresholds so a short real
// conversation actually goes through official compaction.
async function store(directory, limits = {}) {
  const runtime = await ModelRuntime.create({ authPath: path.join(directory, 'auth.json'), modelsPath: null, refreshOnCreate: false });
  const registration = { api: config.api, apiKey: config.apiKey, baseUrl: config.baseUrl,
    models: providerRegistration({ api: config.api, modelId: config.model, maxTokens: limits.maxTokens || config.maxTokens, contextWindow: limits.contextWindow || config.contextWindow, toolParameterMode: config.toolParameterMode }).models };
  runtime.registerProvider('eval', registration);
  return createDurableSessionStore({ sessionRoot: path.join(directory, 'sessions'), workspaceRoot: path.join(directory, 'workspace'),
    toolParameterMode: config.toolParameterMode,
    getModels: entry => { const models = createModels(); models.setProvider(withToolParameterMode(runtime.getProvider('eval'), () => entry.input?.toolParameterMode ?? config.toolParameterMode)); return models; },
    getModelRef: () => ({ provider: 'eval', modelId: config.model }), buildTools: () => [],
    // Attachments are named only; the eval never reads real media bytes.
    authorizeTurn: async () => ({ open: true, canvasId: '', permissionMode: 'canvas' }),
    completeTurn: async () => {}, settings: { retry: { maxRetries: 1 }, ...(limits.compaction ? { compaction: limits.compaction } : {}) } });
}

function content(turn) {
  const listing = (turn.attachments || []).map((item, index) => `${index + 1}. ${item.name}（${item.kind}，resourceId=${item.resourceId}）`).join('\n');
  return listing ? [{ type: 'text', text: turn.text }, { type: 'text', text: `[本轮附件，按添加顺序]\n${listing}` }] : turn.text;
}

async function runScenario(scenario, attempt) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), `vetra-eval-${scenario.id}-`));
  const durable = await store(directory, scenario.limits);
  const entry = await durable.createSession(`creation:eval-${scenario.id}-${attempt}`);
  const filler = Array.from({ length: scenario.long || 0 }, (_, index) => ({ text: scenario.fillerText ? scenario.fillerText(index + 1) : `第 ${index + 1} 个无关小问题：用一句话解释一个常见的摄影术语。` }));
  const turns = scenario.long ? [scenario.turns[0], ...filler, ...scenario.turns.slice(1)] : scenario.turns;
  const results = [], settled = [];
  try {
    for (const [index, turn] of turns.entries()) {
      const turnId = `${scenario.id}-${attempt}-${index}`;
      const before = requests, started = Date.now();
      let record;
      try {
        const base = { turnId, requestId: turnId, userText: turn.text, content: content(turn), attachments: turn.attachments || [], skillMode: turn.skillMode || 'default' };
        // Mirrors server.mjs: earlier works and undelivered generations reach the
        // model as materials, and every preparation asks the model.
        const preparation = turn.prepare && { creationOutputs: turn.outputs || [], attachments: turn.attachments || [], creationUndelivered: turn.undelivered };
        // A clarification answer re-prepares the original request, as server.mjs does.
        const asked = turn.clarification && [...results].reverse().find(item => item.record.generationContext?.status === 'needs_clarification');
        const clarification = asked && { question: asked.record.generationContext.question, answer: turn.clarification, fromTurnId: asked.turnId };
        const answerText = clarification ? [{ type: 'text', text: `[用户对上一次准备提出的澄清问题的回答，仅用于确定参考素材、修改对象和操作类型，不得写进 prompt]\n问题：${clarification.question.slice(0, 2000)}\n回答：${clarification.answer.slice(0, 2000)}` }] : [];
        // As in server.mjs, the snapshot is taken first: it releases unanswered
        // questions, and the released count becomes a material note.
        const snapshot = turn.prepare ? await durable.generationSnapshot(entry, turn.attachments || [], generatedWorkAttachments(turn.outputs || []), turnId) : null;
        const input = turn.prepare
          ? { ...base, generationPreparation: turn.prepare, generationPreferences: { requestId: turnId, model: 'eval-media', count: 1, options: {} }, ...(turn.undelivered ? { creationUndelivered: turn.undelivered } : {}),
            ...(clarification ? { generationClarification: clarification } : {}),
            content: [...(typeof base.content === 'string' ? [{ type: 'text', text: base.content }] : base.content), ...preparationMaterials({ ...preparation, releasedQuestions: snapshot.releasedQuestions }).map(text => ({ type: 'text', text })), ...answerText],
            ...snapshot }
          : base;
        // A retry turn resubmits the latest failed turn the way the UI retry does.
        const failed = turn.retryFailed && [...settled].reverse().find(item => item.error);
        if (turn.retryFailed && !failed) throw Object.assign(new Error('没有可重试的失败轮次'), { reason: 'eval_no_failed_turn' });
        failUpstream = Boolean(turn.failUpstream);
        record = await durable.wait(entry, await durable.submit(entry, failed ? durableRetryInput([failed], { turnId, requestId: turnId, retryOfTurnId: failed.turnId }) : input));
        settled.push(record);
      } catch (error) { record = { error: String(error?.message || error), errorReason: error?.reason || 'eval_exception' }; }
      finally { failUpstream = false; }
      // Official compactions that became the active context head so far (model or fallback summaries).
      const compactions = await entry.continuity.read().then(doc => doc.compactions?.filter(item => item.applied).length || 0, () => null);
      const score = turn.expect ? scoreTurn(turn, { ...record, compactions }) : null;
      if (score && turn.expect.compactionsAtLeast && !(compactions >= turn.expect.compactionsAtLeast)) { score.pass = false; score.failures.push(`压缩：期望至少 ${turn.expect.compactionsAtLeast} 次，实际 ${compactions}`); }
      results.push({ index, turnId, text: turn.text, prepare: turn.prepare, ms: Date.now() - started, requests: requests - before, score, compactions,
        record: { error: record.error ?? null, errorReason: record.errorReason ?? null, questions: (record.questions || []).length,
          loadedSkills: (record.loadedSkills || []).map(skill => skill.skillName || skill.skillId), generationContext: record.generationContext ?? null,
          reply: String(record.reply || '').slice(0, 600) } });
    }
  } finally {
    await durable.disposeAll();
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
  return results;
}

const selected = SCENARIOS.filter(item => !only.size || only.has(item.id));
const report = { model: config.model, api: config.api, toolParameterMode: config.toolParameterMode, startedAt: new Date().toISOString(), repeat, scenarios: [] };
for (const scenario of selected) for (let attempt = 1; attempt <= repeat; attempt++) {
  process.stdout.write(`${scenario.id} #${attempt} … `);
  const turns = await runScenario(scenario, attempt);
  const scored = turns.filter(item => item.score);
  const passed = scored.every(item => item.score.pass);
  report.scenarios.push({ id: scenario.id, group: scenario.group, attempt, passed, turns });
  console.log(passed ? '通过' : `失败：${scored.flatMap(item => item.score.failures).join('；')}`);
}

const summary = {};
for (const item of report.scenarios) {
  const group = summary[item.group] ||= { runs: 0, passed: 0, ms: 0, requests: 0, failures: {} };
  group.runs++; if (item.passed) group.passed++;
  for (const turn of item.turns) {
    group.ms += turn.ms; group.requests += turn.requests;
    for (const failure of turn.score?.failures || []) { const key = failure.split('：')[0]; group.failures[key] = (group.failures[key] || 0) + 1; }
  }
}
const preparationTurns = report.scenarios.flatMap(item => item.turns).filter(turn => turn.prepare);
report.summary = { groups: summary,
  preparationSuccessRate: preparationTurns.length ? preparationTurns.filter(turn => !turn.record.error).length / preparationTurns.length : null,
  clarificationRate: preparationTurns.length ? preparationTurns.filter(turn => turn.record.generationContext?.status === 'needs_clarification').length / preparationTurns.length : null,
  textReplyRate: preparationTurns.length ? preparationTurns.filter(turn => turn.record.generationContext?.status === 'not_generation').length / preparationTurns.length : null,
  totalRequests: requests };
console.log('\n分组            通过/总数   平均耗时   模型请求   主要失败');
for (const [name, group] of Object.entries(summary)) {
  const top = Object.entries(group.failures).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([key, count]) => `${key}×${count}`).join('、') || '-';
  console.log(`${name.padEnd(14)}  ${`${group.passed}/${group.runs}`.padEnd(9)}  ${`${Math.round(group.ms / group.runs / 1000)}s`.padEnd(8)}  ${String(group.requests).padEnd(8)}  ${top}`);
}
const fmt = value => value === null ? '-' : `${Math.round(value * 100)}%`;
console.log(`\n准备成功率 ${fmt(report.summary.preparationSuccessRate)}  澄清率 ${fmt(report.summary.clarificationRate)}  文字回复率 ${fmt(report.summary.textReplyRate)}  总请求 ${requests}`);
const outputDirectory = path.join(root, '.local', 'evals');
fs.mkdirSync(outputDirectory, { recursive: true });
const file = path.join(outputDirectory, `creation-${config.model.replace(/[^\w.-]+/g, '_')}-${Date.now()}.json`);
fs.writeFileSync(file, JSON.stringify(report, null, 2));
console.log(`报告：${file}`);
