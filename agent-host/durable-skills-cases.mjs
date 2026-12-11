// Skill adoption is scoped to each turn; history retains the transcript. Root reasoning
// level reaches the provider request. Local fake model only; no paid calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { createModels } from '@earendil-works/pi-ai/models';
import { agentThinkingLevel, createDurableSessionStore } from './durable-session-owner.mjs';

const hash = (c) => c.repeat(64);
const batches = { skillId: 'batches', versionId: 'v1', contentHash: hash('a') };
const landscape = { skillId: 'landscape', versionId: 'v1', contentHash: hash('b') };
const catalogOnly = { skillId: 'catalog-only', versionId: 'v3', contentHash: hash('c') };
const bodies = {
  batches: { name: '短剧资产分批', description: '先出角色，再出场景', instruction: '第一步：只做 4 张竖版角色图，做完停下等确认。第二步：场景图。' },
  landscape: { name: '横版改写', description: '改为横版', instruction: '所有画面改为 16:9 横版。' },
  'catalog-only': { name: '采访切片', description: '保留采访原话', instruction: '按原话切出三个镜头。' },
};
const resourceFor = (pin) => ({ pin, ...bodies[pin.skillId], version: pin.versionId.slice(1), files: [], unsupportedCapabilities: [] });

async function skillFixture(directory, { thinkingLevel, script = () => null, reply = (_body, index) => `reply ${index}`, gate = async () => {}, readSkill = resourceFor } = {}) {
  const payloads = [], reads = [], catalogs = [];
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')); payloads.push(body);
    await gate(body, payloads.length);
    const scripted = script(body, payloads.length);
    const generationTool = body.tools?.find(item => item.function?.name === 'generation_context_submit');
    const latestUserIndex = body.messages?.findLastIndex(message => message.role === 'user') ?? -1;
    const completedTool = generationTool && body.messages?.slice(latestUserIndex + 1).some(message => message.role === 'tool');
    let tool = scripted;
    if (!tool && generationTool && !completedTool) {
      try {
        const result = JSON.parse(reply(body, payloads.length));
        if (result && ['ready', 'needs_clarification'].includes(result.status)) tool = {
          name: 'generation_context_submit',
          args: { status: result.status, operation: result.operation || (result.status === 'ready' ? 'create' : 'none'),
            prompt: result.prompt || '', constraints: result.constraints || [], references: result.references || [], question: result.question || '', reply: '' },
        };
      } catch {}
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const frame = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] }) + '\n\n');
    if (tool) frame({ role: 'assistant', tool_calls: [{ index: 0, id: `call-${payloads.length}`, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.args) } }] });
    else frame({ role: 'assistant', content: completedTool ? '' : reply(body, payloads.length) });
    frame({}, tool ? 'tool_calls' : 'stop'); res.end('data: [DONE]\n\n');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const runtime = await ModelRuntime.create({ authPath: path.join(directory, 'auth.json'), modelsPath: null, refreshOnCreate: false });
  runtime.registerProvider('vetra', { api: 'openai-completions', apiKey: 'synthetic', baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    models: [{ id: 'thinker', name: 'thinker', reasoning: true, input: ['text'], contextWindow: 200000, maxTokens: 16384,
      compat: { supportsReasoningEffort: true, supportsStrictMode: true }, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  const models = createModels(); models.setProvider(runtime.getProvider('vetra'));
  const store = createDurableSessionStore({ sessionRoot: path.join(directory, 'sessions'), workspaceRoot: path.join(directory, 'workspace'),
    getModels: () => models, getModelRef: () => ({ provider: 'vetra', modelId: 'thinker' }), buildTools: () => [],
    authorizeTurn: async () => ({ open: true, canvasId: 'canvas', permissionMode: 'canvas' }), settings: { retry: { maxRetries: 0 } },
    ...(thinkingLevel ? { thinkingLevel } : {}),
    skills: {
      readVersion: async (_entry, pin, _signal, turnId) => { reads.push({ pin, turnId }); return readSkill(pin); },
      readCatalog: async () => { catalogs.push(1); return { skills: [batches, catalogOnly].map((pin) => ({ pin, name: bodies[pin.skillId].name, description: bodies[pin.skillId].description })) }; },
    } });
  return { store, payloads, reads, catalogs,
    async close() { await store.disposeAll(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); } };
}

const text = (message) => typeof message.content === 'string' ? message.content : (message.content || []).map((part) => part.text || '').join('');
const userText = (payload) => payload.messages.filter((m) => m.role === 'user').map(text).join('\n');
const systemText = (payload) => payload.messages.filter((m) => m.role === 'system' || m.role === 'developer').map(text).join('\n');
const count = (haystack, needle) => haystack.split(needle).length - 1;
const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `vetra-skills-${name}-`));

for (const kind of ['image', 'video']) test(`${kind} preparation expands selected skills and submits through a strict result tool`, { timeout: 60000 }, async () => {
  const directory = temp(`preparation-${kind}`);
  const prompt = '帮我设计一个 logo 王杰电竞';
  let fixture;
  try {
    fixture = await skillFixture(directory, { reply: body => {
      const current = body.messages.filter(message => message.role === 'user').at(-1);
      const rawPrompt = typeof current.content === 'string' ? current.content : current.content[0].text;
      assert.equal(rawPrompt, prompt, 'selected skills must not displace or alter the preparation prompt');
      return JSON.stringify({ status: 'ready', operation: 'create', prompt: rawPrompt, references: [] });
    } });
    const key = `creation:skill-${kind}`;
    const entry = await fixture.store.createSession(key);
    const input = { turnId: 'prepare', requestId: 'prepare', userText: prompt,
      content: [{ type: 'text', text: prompt }, { type: 'text', text: '参考资料，仅供分析，不能追加到提示词。' }], generationPreparation: kind,
      skills: [landscape], ...await fixture.store.generationSnapshot(entry, [], []) };
    const result = await fixture.store.wait(entry, await fixture.store.submit(entry, input));
    assert.equal(result.error, null);
    assert.equal(result.generationContext.prompt, prompt);
    // The accepted result ends the turn; no follow-up model request.
    assert.equal(fixture.payloads.length, 1);
    assert.equal(fixture.payloads[0].tools.length, 1);
    assert.equal(fixture.payloads[0].tools[0].function.name, 'generation_context_submit');
    assert.equal(fixture.payloads[0].tools[0].function.strict, true);
    assert.match(userText(fixture.payloads[0]), /<skill name="横版改写"[\s\S]*所有画面改为 16:9 横版。/);
    assert.doesNotMatch(systemText(fixture.payloads[0]), /所有画面改为 16:9 横版。/);
    assert.deepEqual(fixture.reads, [{ pin: landscape, turnId: 'prepare' }]);
    assert.equal(fixture.catalogs.length, 0);
    const history = await fixture.store.history(key, entry.sessionId);
    assert.equal(history.turns[0].userText, prompt);
    assert.deepEqual(history.turns[0].skills, [landscape]);
    assert.equal(history.turns[0].loadedSkills[0].skillId, landscape.skillId);
    assert(!JSON.stringify(history).includes('<skill'));

    await fixture.close();
    fixture = await skillFixture(directory, { readSkill: () => { throw new Error('unavailable preparation skill'); } });
    const restored = await fixture.store.ensureSession(key, entry.sessionId);
    const replay = await fixture.store.wait(restored, await fixture.store.submit(restored, input));
    assert.deepEqual(replay.generationContext, result.generationContext);
    assert.equal(fixture.reads.length, 0);
    assert.equal(fixture.payloads.length, 0);
    await assert.rejects(fixture.store.submit(restored, { ...input, turnId: 'new-preparation', requestId: 'new-preparation',
      ...await fixture.store.generationSnapshot(restored, [], []) }), /unavailable preparation skill/);
    assert.equal(fixture.payloads.length, 0);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('explicit skill re-selection is revalidated and recorded per turn after restart', { timeout: 60000 }, async () => {
  const directory = temp('transcript');
  let fixture;
  try {
    fixture = await skillFixture(directory);
    const entry = await fixture.store.createSession('canvas');
    const first = await fixture.store.submit(entry, { turnId: 'turn-1', content: '按技能做角色图', userText: '按技能做角色图', skills: [{ ...batches, skillName: '短剧资产分批' }] });
    assert.equal((await fixture.store.wait(entry, first)).error, null);
    const one = fixture.payloads.at(-1);
    assert.match(userText(one), /<skill name="短剧资产分批" version="1" skillId="batches"/);
    assert.match(userText(one), /第一步：只做 4 张竖版角色图[\s\S]*<\/skill>\n\n按技能做角色图/);
    assert.doesNotMatch(systemText(one), /第一步/, 'skill body must not be a per-turn system section');
    // Explicit selection hides the catalog: the model may not swap the user's skill.
    assert.doesNotMatch(systemText(one), /<id>catalog-only<\/id>/);
    assert.deepEqual(fixture.reads.map((read) => read.turnId), ['turn-1']);

    const second = await fixture.store.submit(entry, { turnId: 'turn-2', content: 'A', userText: 'A' });
    assert.equal((await fixture.store.wait(entry, second)).error, null);
    const two = fixture.payloads.at(-1);
    const all = JSON.stringify(two.messages);
    assert(!all.includes('Removed system prompt section'), all);
    assert.equal(count(userText(two), '第一步：只做 4 张竖版角色图'), 1);
    const withoutTask = value => value.replace(/<(vetra_task_context|vetra_continuity|vetra_skill_catalog)>[\s\S]*?<\/\1>\s*/g, '');
    assert.equal(withoutTask(systemText(two)), withoutTask(systemText(one)), 'entry rules remain stable');
    assert.match(systemText(two), /<available_skills>[\s\S]*<id>catalog-only<\/id>/, 'auto routing offers the catalog');
    assert.match(systemText(two), /"task":"A"/);
    assert.match(systemText(two), /\[skill-pins\]\n\[\]/, 'new task does not inherit earlier skill instructions');
    assert.equal(fixture.reads.length, 1);

    const history = await fixture.store.history('canvas', entry.sessionId);
    assert.deepEqual(history.turns.map((turn) => turn.userText), ['按技能做角色图', 'A']);
    assert(!JSON.stringify(history).includes('<skill'), 'history must show only the user text');
    assert.equal(history.turns[0].skills[0].skillId, 'batches');
    assert.deepEqual(history.turns[0].loadedSkills, [{ ...batches, skillName: '短剧资产分批', version: '1', source: 'selected', turnId: 'turn-1' }]);
    assert.deepEqual(history.turns[1].loadedSkills, []);
    assert.deepEqual(history.loadedSkills, history.turns[0].loadedSkills);
    const listed = await fixture.store.listCanvasSessions('canvas');
    assert.equal(listed[0].title, '按技能做角色图');

    await fixture.close();
    fixture = await skillFixture(directory);
    const restored = await fixture.store.ensureSession('canvas', entry.sessionId);
    const third = await fixture.store.submit(restored, { turnId: 'turn-3', content: '重新选了同一个技能', userText: '重新选了同一个技能', skills: [batches] });
    assert.equal((await fixture.store.wait(restored, third)).error, null);
    const three = fixture.payloads.at(-1);
    assert.deepEqual(fixture.reads.map(read => read.turnId), ['turn-3'], 'new adoption must revalidate the fixed version');
    const restoredHistory = await fixture.store.history('canvas', entry.sessionId, { limit: 1 });
    const adopted = { ...batches, skillName: '短剧资产分批', version: '1', source: 'selected', turnId: 'turn-3' };
    assert.deepEqual(restoredHistory.loadedSkills, [...history.loadedSkills, adopted]);
    assert.deepEqual(restoredHistory.turns.at(-1).loadedSkills, [adopted]);
    assert.match(systemText(three), /\[skill-pins\]\n\[\{"skillId":"batches"/);
    assert.equal(count(userText(three), '第一步：只做 4 张竖版角色图'), 2, 'each selected turn has its own skill body');
    assert(!JSON.stringify(three.messages).includes('Removed system prompt section'));
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('a skill selected with a supplement joins the transcript once', { timeout: 60000 }, async () => {
  const directory = temp('supplement');
  let fixture, release, arrived;
  const held = new Promise((resolve) => { release = resolve; });
  const first = new Promise((resolve) => { arrived = resolve; });
  try {
    fixture = await skillFixture(directory, { gate: async (_body, index) => { if (index === 1) { arrived(); await held; } } });
    const entry = await fixture.store.createSession('canvas');
    const submission = await fixture.store.submit(entry, { turnId: 'turn-1', content: '做角色图', userText: '做角色图' });
    await first;
    await fixture.store.supplement(entry, { requestId: 'wide', content: '改成横版', input: { message: '改成横版', attachments: [], skills: [landscape] } });
    // A retried identical supplement is accepted without loading again.
    await fixture.store.supplement(entry, { requestId: 'wide', content: '改成横版', input: { message: '改成横版', attachments: [], skills: [landscape] } });
    await fixture.store.supplement(entry, { requestId: 'wide-again', content: '保持横版', input: { message: '保持横版', attachments: [], skills: [landscape] } });
    release();
    const record = await fixture.store.wait(entry, submission);
    assert.equal(record.error, null);
    assert.deepEqual(record.supplements, ['改成横版', '保持横版']);
    const last = fixture.payloads.at(-1);
    assert.equal(count(userText(last), '所有画面改为 16:9 横版。'), 1);
    assert.match(userText(last), /<\/skill>\n\n改成横版/);
    assert.equal(fixture.reads.length, 1);
    const history = await fixture.store.history('canvas', entry.sessionId);
    assert(!JSON.stringify(history).includes('<skill'), 'public history must not expose expanded skill bodies');
    assert.deepEqual(record.loadedSkills, [{ ...landscape, skillName: '横版改写', version: '1', source: 'selected', turnId: 'turn-1' }]);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('recovering an interrupted round resubmits the stored expanded input without reloading', { timeout: 60000 }, async () => {
  const directory = temp('recover');
  let fixture, arrived;
  const first = new Promise((resolve) => { arrived = resolve; });
  try {
    fixture = await skillFixture(directory, { gate: async () => { arrived(); await new Promise(() => {}); } });
    const entry = await fixture.store.createSession('canvas');
    await fixture.store.submit(entry, { turnId: 'turn-1', content: '做角色图', userText: '做角色图', skills: [batches] });
    await first;
    assert.equal(fixture.reads.length, 1);
    await fixture.close();
    fixture = await skillFixture(directory);
    const restored = await fixture.store.ensureSession('canvas', entry.sessionId);
    const submission = await fixture.store.recover(restored);
    const record = await fixture.store.wait(restored, submission);
    assert.equal(record.error, null, JSON.stringify(record));
    assert.equal(fixture.reads.length, 0, 'recovery must not reload the skill');
    assert.equal(count(userText(fixture.payloads.at(-1)), '第一步：只做 4 张竖版角色图'), 1);
    assert.equal(record.userText, '做角色图');
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('skill_load loads an advertised skill into the transcript and records it', { timeout: 60000 }, async () => {
  const directory = temp('load');
  let fixture;
  try {
    fixture = await skillFixture(directory, { script: (body) => body.messages.some((m) => m.role === 'tool') ? null : { name: 'skill_load', args: { id: 'catalog-only' } } });
    const entry = await fixture.store.createSession('canvas');
    const first = await fixture.store.submit(entry, { turnId: 'turn-1', content: '帮我切采访', userText: '帮我切采访' });
    assert.equal((await fixture.store.wait(entry, first)).error, null);
    assert(fixture.payloads[0].tools.some((tool) => tool.function?.name === 'skill_load'));
    const result = fixture.payloads[1].messages.find((m) => m.role === 'tool');
    assert.match(text(result), /<skill name="采访切片" version="3" skillId="catalog-only"[\s\S]*按原话切出三个镜头。/);
    assert.deepEqual(fixture.reads.map((read) => read.pin), [{ skillId: 'catalog-only', versionId: 'v3', contentHash: hash('c') }]);
    const history = await fixture.store.history('canvas', entry.sessionId);
    assert.deepEqual(history.loadedSkills, [{ ...catalogOnly, skillName: '采访切片', version: '3', source: 'tool', turnId: 'turn-1' }]);
    assert.deepEqual(history.turns[0].loadedSkills, history.loadedSkills);
    // A later explicit selection is a new adoption, even after a tool read.
    const second = await fixture.store.submit(entry, { turnId: 'turn-2', content: '继续', userText: '继续', skills: [catalogOnly] });
    assert.equal((await fixture.store.wait(entry, second)).error, null);
    assert.deepEqual(fixture.reads.map(read => read.turnId), ['turn-1', 'turn-2']);
    assert.equal(count(JSON.stringify(fixture.payloads.at(-1).messages), '按原话切出三个镜头。'), 2);
    const updated = await fixture.store.history('canvas', entry.sessionId);
    assert.deepEqual(updated.turns.at(-1).loadedSkills, [{ ...catalogOnly, skillName: '采访切片', version: '3', source: 'selected', turnId: 'turn-2' }]);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('a later selection cannot silently reuse history when the fixed skill is unavailable', { timeout: 60000 }, async () => {
  const directory = temp('unavailable');
  let fixture;
  try {
    fixture = await skillFixture(directory);
    const entry = await fixture.store.createSession('canvas');
    const first = await fixture.store.submit(entry, { turnId: 'turn-1', content: '用这个技能', userText: '用这个技能', skills: [batches] });
    assert.equal((await fixture.store.wait(entry, first)).error, null);
    await fixture.close();
    fixture = await skillFixture(directory, { readSkill: () => { throw Object.assign(new Error('skill unavailable'), { reason: 'skill_unavailable' }); } });
    const restored = await fixture.store.ensureSession('canvas', entry.sessionId);
    await assert.rejects(fixture.store.submit(restored, { turnId: 'turn-2', content: '再次选择', userText: '再次选择', skills: [batches] }),
      error => error.reason === 'skill_unavailable');
    assert.equal(fixture.reads.length, 1);
    assert.equal(fixture.payloads.length, 0, 'a failed read must not dispatch a model request');
    const history = await fixture.store.history('canvas', entry.sessionId);
    assert.equal(history.loadedSkills.length, 1);
    assert.equal(history.loadedSkills[0].turnId, 'turn-1');
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('long task context keeps the full user message and all structured targets in the provider request', { timeout: 60000 }, async () => {
  const directory = temp('long-context');
  let fixture;
  try {
    fixture = await skillFixture(directory);
    const entry = await fixture.store.createSession('canvas');
    const content = '参考附件改标题🙂，保持背景。\n'.repeat(2000);
    const references = [{ id: 'reference', versionId: 'v2' }];
    const selectedNodeIds = ['title'];
    const attachments = [{ resourceId: 'image', kind: 'image', name: '参考图', mimeType: 'image/png', bytes: 1, purpose: 'analysis' }];
    const submission = await fixture.store.submit(entry, { turnId: 'turn-1', content, userText: content, references, selectedNodeIds, attachments });
    const record = await fixture.store.wait(entry, submission);
    assert.equal(record.error, null);
    const payload = fixture.payloads.at(-1);
    const actual = userText(payload);
    assert(actual === content, 'the full user message must reach the provider unchanged');
    const materials = JSON.parse(systemText(payload).match(/\[task-materials\]\n([^\n]*)/)[1]);
    assert.deepEqual(materials.references, references);
    assert.deepEqual(materials.selectedNodeIds, selectedNodeIds);
    assert.deepEqual(materials.attachments, [{ resourceId: 'image', kind: 'image', name: '参考图', mimeType: 'image/png', purpose: 'analysis' }]);
    assert.equal(materials.truncation.task.source, 'current-user-message');
    assert(record.contextReport.sources.find(item => item.source === 'task-materials').bytes <= 16000);
    assert.equal(record.userText, content);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('oversized essential context fails with an explicit receipt before model dispatch', { timeout: 60000 }, async () => {
  const directory = temp('context-overflow');
  let fixture;
  try {
    fixture = await skillFixture(directory);
    const entry = await fixture.store.createSession('canvas');
    const first = await fixture.store.submit(entry, { turnId: 'turn-1', content: '先看标题', userText: '先看标题' });
    assert.equal((await fixture.store.wait(entry, first)).error, null);
    const submission = await fixture.store.submit(entry, { turnId: 'turn-2', content: '读取引用', userText: '读取引用',
      references: [{ id: 'reference', excerpt: '完整材料'.repeat(2000) }] });
    const record = await fixture.store.wait(entry, submission);
    assert.match(record.error, /任务引用、选区或附件信息超出上下文预算/);
    assert.equal(record.errorReason, 'context_materials_too_large');
    assert.equal(fixture.payloads.length, 1, 'failed sections must not dispatch using the previous task context');
    const history = await fixture.store.history('canvas', entry.sessionId);
    assert.equal(history.active, null);
    assert.equal(history.turns.at(-1).error, record.error);
    const next = await fixture.store.submit(entry, { turnId: 'turn-3', content: '只看标题', userText: '只看标题' });
    assert.equal((await fixture.store.wait(entry, next)).error, null, 'the next valid task must not inherit the failure');
    assert.equal(fixture.payloads.length, 2);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('thinking level defaults to low, honours the env, and reaches existing conversations on their next turn', { timeout: 60000 }, async () => {
  assert.equal(agentThinkingLevel({}), 'low');
  assert.equal(agentThinkingLevel({ VETRA_AGENT_THINKING: 'HIGH' }), 'high');
  assert.equal(agentThinkingLevel({ VETRA_AGENT_THINKING: 'off' }), 'off');
  assert.equal(agentThinkingLevel({ VETRA_AGENT_THINKING: 'xhigh' }), 'low');
  const directory = temp('thinking');
  let fixture;
  const previous = process.env.VETRA_AGENT_THINKING;
  try {
    delete process.env.VETRA_AGENT_THINKING;
    fixture = await skillFixture(directory);
    const entry = await fixture.store.createSession('canvas');
    const first = await fixture.store.submit(entry, { turnId: 'turn-1', content: '你好', userText: '你好' });
    assert.equal((await fixture.store.wait(entry, first)).error, null);
    assert.equal(fixture.payloads.at(-1).reasoning_effort, 'low');
    await fixture.close();
    fixture = await skillFixture(directory, { thinkingLevel: 'off' });
    const off = await fixture.store.ensureSession('canvas', entry.sessionId);
    const second = await fixture.store.submit(off, { turnId: 'turn-2', content: '再来', userText: '再来' });
    assert.equal((await fixture.store.wait(off, second)).error, null);
    assert.equal(fixture.payloads.at(-1).reasoning_effort, undefined);
    await fixture.close();
    process.env.VETRA_AGENT_THINKING = 'medium';
    fixture = await skillFixture(directory);
    const medium = await fixture.store.ensureSession('canvas', entry.sessionId);
    const third = await fixture.store.submit(medium, { turnId: 'turn-3', content: '继续', userText: '继续' });
    assert.equal((await fixture.store.wait(medium, third)).error, null);
    assert.equal(fixture.payloads.at(-1).reasoning_effort, 'medium');
  } finally {
    if (previous === undefined) delete process.env.VETRA_AGENT_THINKING; else process.env.VETRA_AGENT_THINKING = previous;
    await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true });
  }
});
