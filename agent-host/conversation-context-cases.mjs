import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { modelFixture } from './test-support/durable-model-switch-probe.mjs';
import { durableRetryInput } from './durable-session-owner.mjs';
import { canonicalContext, contextDigest } from './context-continuity.mjs';

const logo = { resourceId: 'owned-logo', kind: 'image', name: 'vt logo', mimeType: 'image/png', bytes: 123, purpose: 'analysis' };
const ready = JSON.stringify({ status: 'ready', operation: 'edit', prompt: 'Change the background to white', constraints: [1], references: [{ resourceId: logo.resourceId, role: 'edit-target' }] });

test('rejected generation context settles as a retryable failure without more model work', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-conflict-'));
  const prompt = '其他不变 ';
  const response = JSON.stringify({ status: 'ready', operation: 'create', prompt, constraints: [], references: [] });
  let fixture, reject = true, acknowledgements = 0;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ text: response }), {
      completeTurn: async ({ record }) => {
        acknowledgements++;
        if (reject && record.generationContext) throw Object.assign(new Error('context rejected'), { reason: 'generation_context_conflict' });
      },
    });
    const key = 'creation:context-conflict', entry = await fixture.store.createSession(key);
    const input = { turnId: 'prepare', requestId: 'prepare', content: prompt, userText: prompt,
      generationPreparation: 'image', ...await fixture.store.generationSnapshot(entry, [], []) };
    const result = await fixture.store.wait(entry, await fixture.store.submit(entry, input));
    assert.equal(result.errorReason, 'generation_context_conflict');
    assert.equal(result.status, 'failed');
    assert.equal(result.generationContext, undefined);
    assert.equal(result.reply, '');
    assert.deepEqual(result.retryInput.content, [{ type: 'text', text: prompt }]);
    assert.equal((await fixture.store.history(key, entry.sessionId)).active, null);
    assert.equal(acknowledgements, 2);
    // The result tool ends the turn: one model request per preparation.
    assert.equal(fixture.requests.length, 1);
    reject = false;
    const retry = durableRetryInput([result], { turnId: 'retry', requestId: 'retry', retryOfTurnId: result.turnId });
    const retried = await fixture.store.wait(entry, await fixture.store.submit(entry, retry));
    assert.equal(retried.error, null);
    assert.equal(retried.generationContext.rawPrompt, prompt);
    assert.equal(fixture.requests.length, 2);
    assert.equal((await fixture.store.history(key, entry.sessionId)).turns.length, 1);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('persisted context conflict recovers across a lost finalization acknowledgement without model replay', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-conflict-recover-'));
  const key = 'creation:context-conflict-recover', prompt = '其他不变';
  const unavailable = () => Object.assign(new Error('connection lost'), { reason: 'host_unreachable' });
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ text: JSON.stringify({ status: 'ready', operation: 'create', prompt, constraints: [], references: [] }) }), { completeTurn: async () => { throw unavailable(); } });
    const entry = await fixture.store.createSession(key), sessionId = entry.sessionId;
    const input = { turnId: 'prepare', requestId: 'prepare', content: prompt, userText: prompt, generationPreparation: 'image', ...await fixture.store.generationSnapshot(entry, [], []) };
    await assert.rejects(fixture.store.wait(entry, await fixture.store.submit(entry, input)), { reason: 'host_unreachable' });
    assert.equal(fixture.requests.length, 1);
    await fixture.close(); fixture = null;
    let acknowledgements = 0;
    fixture = await modelFixture(directory, 'astra', ['astra'], undefined, { completeTurn: async ({ record }) => {
      acknowledgements++;
      if (record.generationContext) throw Object.assign(new Error('context rejected'), { reason: 'generation_context_conflict' });
      throw unavailable();
    } });
    const restored = await fixture.store.ensureSession(key, sessionId);
    await assert.rejects(fixture.store.recover(restored), { reason: 'host_unreachable' });
    assert.equal(acknowledgements, 2);
    assert.equal(fixture.requests.length, 0);
    await fixture.close(); fixture = null;
    fixture = await modelFixture(directory, 'astra', ['astra'], undefined, { completeTurn: async ({ record }) => {
      assert.equal(record.generationContext, undefined);
      assert.equal(record.errorReason, 'generation_context_conflict');
    } });
    const reopened = await fixture.store.ensureSession(key, sessionId);
    await fixture.store.recover(reopened);
    const history = await fixture.store.history(key, sessionId);
    assert.equal(history.active, null);
    assert.equal(history.turns.length, 1);
    assert.equal(history.turns[0].errorReason, 'generation_context_conflict');
    assert.equal(history.turns[0].generationContext, undefined);
    await fixture.store.recover(reopened);
    assert.equal(fixture.requests.length, 0);
    assert.equal(fixture.completed.length, 1);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('a model without strict tool support prepares through the same tool without strict sampling', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-strict-unsupported-'));
  let fixture;
  try {
    const prompt = '一只狗';
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ text: JSON.stringify({ status: 'ready', operation: 'create', prompt, constraints: [], references: [], question: '' }) }), { strictMode: false });
    const entry = await fixture.store.createSession('creation:strict-unsupported');
    const input = { turnId: 'prepare', requestId: 'prepare', content: prompt, userText: prompt,
      generationPreparation: 'image', ...await fixture.store.generationSnapshot(entry, [], []) };
    const result = await fixture.store.wait(entry, await fixture.store.submit(entry, input));
    assert.equal(result.error, null, JSON.stringify(result));
    assert.equal(result.generationContext.rawPrompt, prompt);
    assert.equal(fixture.requests.length, 1);
    assert.equal(fixture.payloads[0].tools[0].function.name, 'generation_context_submit');
    assert.notEqual(fixture.payloads[0].tools[0].function.strict, true);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('an invalid result goes back to the model, which corrects it within the same turn', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-correct-'));
  let fixture, call = 0;
  try {
    const prompt = '背景换成白色';
    const submit = args => ({ tool: 'generation_context_submit', id: 'submit-' + call, args: { status: 'ready', operation: 'edit', constraints: [], references: [{ resourceId: logo.resourceId, role: 'edit-target' }], question: '', reply: '', ...args } });
    // A polished echo is accepted as-is; an unknown reference is still rejected and corrected.
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ++call === 1
      ? submit({ prompt: '把背景换成白色吧', references: [{ resourceId: 'foreign', role: 'edit-target' }] })
      : submit({ prompt: '把背景换成白色吧' }));
    const entry = await fixture.store.createSession('creation:correct');
    const input = { turnId: 'prepare', requestId: 'prepare', content: prompt, userText: prompt, generationPreparation: 'image', ...await fixture.store.generationSnapshot(entry, [logo], []) };
    const result = await fixture.store.wait(entry, await fixture.store.submit(entry, input));
    assert.equal(result.error, null, JSON.stringify(result));
    assert.equal(result.generationContext.rawPrompt, prompt);
    assert.equal(result.generationContext.prompt, prompt);
    assert.equal(fixture.requests.length, 2);
    assert(JSON.stringify(fixture.payloads[1].messages).includes('references 中有不在资源清单内'));
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('repeated invalid results stop after three submissions with the last reason', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-exhaust-'));
  let fixture;
  try {
    let call = 0;
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ tool: 'generation_context_submit', id: 'bad-' + ++call, args: { status: 'ready', operation: 'edit', prompt: 'x', constraints: [], references: [{ resourceId: 'foreign', role: 'edit-target' }], question: '', reply: '' } }));
    const entry = await fixture.store.createSession('creation:exhaust');
    const input = { turnId: 'prepare', requestId: 'prepare', content: 'x', userText: 'x', generationPreparation: 'image', ...await fixture.store.generationSnapshot(entry, [logo], []) };
    const result = await fixture.store.wait(entry, await fixture.store.submit(entry, input));
    assert.equal(result.errorReason, 'generation_context_invalid_reference');
    assert.equal(result.generationContext, undefined);
    assert.equal(fixture.requests.length, 3);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('creation preparation reuses official conversation, exposes only a strict result tool and survives restart', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-'));
  let fixture;
  try {
    let call = 0, settledSnapshot;
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ text: ++call === 1 ? 'The user confirmed a turquoise vt logo with a lime accent.' : ready }), {
      completeTurn: async ({ record }) => { if (record.generationContext) settledSnapshot = record.generationContext.contextSnapshot; },
    });
    const key = 'creation:owned-conversation';
    const entry = await fixture.store.createSession(key);
    const first = await fixture.store.submit(entry, { turnId: 'analysis', content: 'Remember the vt logo and preserve its lime accent.', userText: 'Remember the vt logo and preserve its lime accent.', attachments: [logo] });
    assert.equal((await fixture.store.wait(entry, first)).error, null);
    const projection = await entry.continuity.ensure();
    const source = projection.sources.find(item => item.turnId === 'analysis');
    await entry.continuity.tools.find(item => item.name === 'context_update').execute('register-confirmed', {
      mutationId: 'confirmed', expectedRevision: projection.revision, workItemId: projection.focusId, action: 'update',
      processedSourceIds: [source.id], todo: [], constraints: [{ id: 'accent', key: 'accent', sourceId: source.id,
        text: 'preserve its lime accent.', evidence: 'user_statement', action: 'activate', replaces: [] }],
    });
    const input = { turnId: 'prepare', clientRequestId: 'context:test', content: 'Change the background to white', userText: 'Change the background to white', permissionMode: 'read-only', generationPreparation: 'image', ...await fixture.store.generationSnapshot(entry, [], []) };
    const submitted = await fixture.store.submit(entry, input);
    const result = await fixture.store.wait(entry, submitted);
    assert.equal(result.error, null);
    assert.equal(result.generationContext.rawPrompt, input.content);
    assert(result.generationContext.contextSnapshot.canonicalJSON);
    assert.deepEqual(settledSnapshot, result.generationContext.contextSnapshot);
    assert.equal(result.generationContext.prompt, input.content + '\n[继承的用户约束] preserve its lime accent.');
    assert.equal(result.generationContext.references[0].attachment.resourceId, logo.resourceId);
    assert.equal(result.reply.includes('references'), false);
    const payload = fixture.payloads[1];
    assert(payload.messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('preserve its lime accent')));
    assert(payload.messages.some(message => message.role === 'assistant' && JSON.stringify(message.content).includes('turquoise vt logo')));
    assert.equal(payload.tools.length, 1);
    assert.equal(payload.tools[0].function.name, 'generation_context_submit');
    assert.equal(payload.tools[0].function.strict, true);
    assert.deepEqual(payload.tools[0].function.parameters.properties.constraints, { type: 'array', items: { type: 'integer' } });
    assert(payload.messages.some(message => typeof message.content === 'string' && message.content.includes('"generationSources":[{"index":1,"text":"preserve its lime accent."}]')));
    assert.equal((await fixture.store.wait(entry, await fixture.store.submit(entry, input))).generationContext.prompt, result.generationContext.prompt);
    assert.equal(fixture.requests.length, 2);
    const sessionId = entry.sessionId;
    await fixture.close();
    fixture = await modelFixture(directory, 'astra', ['astra']);
    const restored = await fixture.store.ensureSession(key, sessionId);
    const replay = await fixture.store.wait(restored, await fixture.store.submit(restored, input));
    assert.equal(replay.generationContext.prompt, result.generationContext.prompt);
    assert.equal(fixture.requests.length, 0);
    const history = await fixture.store.history(key, sessionId);
    const publicTurn = history.turns.find(turn => turn.turnId === 'prepare');
    assert(publicTurn);
    assert.equal(publicTurn.content, undefined);
    assert.equal(publicTurn.generationInput, undefined);
    assert.equal(publicTurn.generationCandidates, undefined);
    assert.equal(publicTurn.generationSources, undefined);
    assert.equal(publicTurn.retryInput, undefined);
    assert.equal(publicTurn.contextSnapshot?.canonicalJSON, undefined);
    assert.equal(publicTurn.generationContext.contextSnapshot.canonicalJSON, undefined);
    assert.equal(publicTurn.generationContext.contextSnapshot.hash, result.generationContext.contextSnapshot.hash);
    assert.equal(publicTurn.contentParts.some(part => part.text?.includes('references')), false);
    const followup = await fixture.store.wait(restored, await fixture.store.submit(restored, { turnId: 'followup', content: 'What was prepared, and was it actually generated?' }));
    assert.equal(followup.error, null);
    const resumedPayload = fixture.payloads[0];
    assert(resumedPayload.messages.some(message => message.role === 'assistant' && JSON.stringify(message.content).includes('并不代表执行或生成成功')));
    assert.equal(resumedPayload.messages.some(message => message.role === 'assistant' && JSON.stringify(message.content).includes('\"status\":\"ready\"')), false);
    assert(resumedPayload.messages.some(message => message.role === 'assistant' && JSON.stringify(message.content).includes('turquoise vt logo')));
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

// Mirrors Go contextcontract Snapshot.Validate and SourceTurns for a settled result.
function assertGoAcceptsInherited(snapshot, constraints) {
  const projection = JSON.parse(snapshot.canonicalJSON);
  assert.equal(canonicalContext(projection), snapshot.canonicalJSON);
  assert.equal(contextDigest(projection), snapshot.hash);
  assert.equal(projection.revision, snapshot.revision);
  assert.equal(projection.focusId, snapshot.workItemId);
  assert(projection.workItems.some(work => work.id === snapshot.workItemId && work.status === 'active' && work.contextEpoch === snapshot.contextEpoch));
  for (const selected of constraints) {
    const item = projection.constraints.find(prior => prior.workItemId === snapshot.workItemId && prior.status === 'active' && prior.source.turnId === selected.turnId && prior.text === selected.text);
    assert(item, JSON.stringify(selected));
    assert.equal(item.evidence, 'user_statement');
    assert.equal(item.source.endByte - item.source.startByte, Buffer.byteLength(item.text));
    assert.equal(item.source.scope, projection.scope); assert.equal(item.source.sessionId, projection.sessionId);
    assert(projection.sources.some(source => source.id === item.source.id && source.processed && source.workItemId === snapshot.workItemId && source.contextEpoch === snapshot.contextEpoch
      && source.turnId === item.source.turnId && source.entryId === item.source.entryId && source.hash === item.source.hash));
  }
}

test('inheriting an unregistered user original adopts it before freezing and keeps the fallback', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-adopt-'));
  const warm = '一只柴犬坐在窗台上。午后暖光。', rainy = '其他不变改成下雨天', inherited = '午后暖光。';
  const settled = [];
  let fixture;
  try {
    let attempts = 0;
    fixture = await modelFixture(directory, 'astra', ['astra'], body => {
      if (!body.tools?.some(tool => tool.function?.name === 'generation_context_submit')) return { text: '好的' };
      attempts++;
      return { tool: 'generation_context_submit', id: 'inherit-' + attempts, args: { status: 'ready', operation: 'create',
        prompt: rainy, constraints: [attempts === 1 ? 9 : 2], references: [], question: '', reply: '' } };
    }, { completeTurn: async ({ record }) => { if (record.generationContext) settled.push(record.generationContext); } });
    const entry = await fixture.store.createSession('creation:adopt');
    assert.equal((await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'warm', content: warm, userText: warm }))).error, null);
    const snapshot = await fixture.store.generationSnapshot(entry, [], []);
    assert.deepEqual(snapshot.generationSources.map(item => item.turnId), ['warm']);
    const input = { turnId: 'prepare', requestId: 'prepare', content: rainy, userText: rainy, generationPreparation: 'image', ...snapshot };
    const result = await fixture.store.wait(entry, await fixture.store.submit(entry, input));
    assert.equal(result.error, null, JSON.stringify(result));
    const context = result.generationContext;
    assert.deepEqual(context.constraints, [{ turnId: 'warm', text: inherited }]);
    assert.equal(context.prompt, rainy + '\n[继承的用户约束] ' + inherited);
    assert.deepEqual(settled.at(-1).contextSnapshot, context.contextSnapshot);
    assertGoAcceptsInherited(context.contextSnapshot, context.constraints);
    // The request-time snapshot stays the record of what the model saw.
    assert(result.contextSnapshot.revision < context.contextSnapshot.revision);
    assert.equal((await entry.continuity.read()).constraints.filter(item => item.adoptedBy === 'generation').length, 1);
    assert.deepEqual(result.contentParts.filter(part => part.toolName === 'generation_context_submit').map(part => part.state), ['failed', 'completed']);
    assert.equal(fixture.requests.length, 3);
    assert(JSON.stringify(fixture.payloads[2].messages).includes('constraints 只能填写 generationSources 中的片段编号'));
    // Adoption does not narrow inheritance: later and earlier originals stay offered.
    assert.equal((await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'later', content: '镜头再低一点', userText: '镜头再低一点' }))).error, null);
    const next = await fixture.store.generationSnapshot(entry, [], []);
    assert(next.generationSources.some(item => item.turnId === 'later'), JSON.stringify(next.generationSources));
    assert(next.generationSources.some(item => item.turnId === 'warm' && item.text === warm), JSON.stringify(next.generationSources));
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('invalid generated reference yields no usable context; canvas cannot enter preparation mode', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-reject-'));
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ text: ready.replace('owned-logo', 'foreign-logo') }));
    const entry = await fixture.store.createSession('creation:owned-conversation');
    const result = await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'invalid', content: 'Edit', generationPreparation: 'image', ...await fixture.store.generationSnapshot(entry, [logo]) }));
    assert(result.error);
    assert.equal(result.generationContext, undefined);
    const canvas = await fixture.store.createSession('canvas');
    await assert.rejects(fixture.store.submit(canvas, { turnId: 'bad-scope', content: 'Edit', generationPreparation: 'image' }), /invalid_generation_preparation/);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('a new creation conversation does not inherit text or assets from another conversation', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-isolation-'));
  let fixture;
  try {
    let call = 0;
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ text: ++call === 1
      ? 'An unrelated prior conversation about a turquoise vt logo.'
      : JSON.stringify({ status: 'ready', operation: 'create', prompt: '一只狗', references: [] }) }));
    const oldEntry = await fixture.store.createSession('creation:old-conversation');
    const oldResult = await fixture.store.wait(oldEntry, await fixture.store.submit(oldEntry, {
      turnId: 'old-turn', content: 'Preserve the turquoise vt logo and its lime accent.', attachments: [logo],
    }));
    assert.equal(oldResult.error, null);

    const newEntry = await fixture.store.createSession('creation:new-conversation');
    const snapshot = await fixture.store.generationSnapshot(newEntry, [], []);
    assert.deepEqual(snapshot.generationCandidates, []);
    assert.deepEqual(snapshot.generationSources, []);
    const result = await fixture.store.wait(newEntry, await fixture.store.submit(newEntry, {
      turnId: 'new-dog', content: '一只狗', userText: '一只狗', generationPreparation: 'image', ...snapshot,
    }));
    assert.equal(result.error, null);
    assert.deepEqual(result.generationContext.references, []);
    assert.equal(result.generationContext.prompt, '一只狗');
    assert.equal(fixture.payloads[1].messages.some(message => JSON.stringify(message.content).includes('turquoise vt logo')), false);
    assert.equal(fixture.payloads[1].messages.some(message => JSON.stringify(message.content).includes('lime accent')), false);
    assert.equal(fixture.requests.length, 2);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('preparation rejects changed history and accepts a fresh snapshot', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-cutoff-'));
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ text: JSON.stringify({ status: 'ready', operation: 'edit', prompt: 'White background', references: [{ resourceId: logo.resourceId, role: 'edit-target' }] }) }));
    const entry = await fixture.store.createSession('creation:owned-conversation');
    const snapshot = await fixture.store.generationSnapshot(entry, [logo]);
    await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'newer', content: 'Preserve the lime accent.' }));
    const input = { turnId: 'prepare', content: 'White background', userText: 'White background', generationPreparation: 'image', ...snapshot };
    await assert.rejects(fixture.store.submit(entry, input), /generation_context_changed/);
    assert.equal(fixture.requests.length, 1);
    const fresh = await fixture.store.generationSnapshot(entry, [logo]);
    const result = await fixture.store.wait(entry, await fixture.store.submit(entry, { ...input, ...fresh }));
    assert.equal(result.error, null);
    assert.equal(fixture.requests.length, 2);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('润色 asks for a polished description and freezes it beside the original prompt', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-polish-'));
  let fixture;
  try {
    const polishedPrompt = '一只毛茸茸的金色小狗坐在午后阳光下的草地上，浅景深，暖色调';
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ tool: 'generation_context_submit', id: 'polish', args: { status: 'ready', operation: 'create', prompt: '一只狗', constraints: [], references: [], question: '', reply: '', polishedPrompt } }));
    const entry = await fixture.store.createSession('creation:polish');
    const input = { turnId: 'prepare', requestId: 'prepare', content: '一只狗', userText: '一只狗', generationPreparation: 'image',
      generationPreferences: { requestId: 'r', model: 'm', count: 1, options: {}, promptStyle: 'polish' }, ...await fixture.store.generationSnapshot(entry, [], []) };
    const result = await fixture.store.wait(entry, await fixture.store.submit(entry, input));
    assert.equal(result.error, null, JSON.stringify(result));
    assert.equal(result.generationContext.rawPrompt, '一只狗');
    assert.equal(result.generationContext.prompt, '一只狗');
    assert.equal(result.generationContext.polishedPrompt, polishedPrompt);
    assert.equal(fixture.requests.length, 1, '润色 needs exactly one model request even with nothing to decide');
    const tool = fixture.payloads[0].tools.find(item => item.function?.name === 'generation_context_submit');
    assert(tool.function.parameters.required.includes('polishedPrompt'));
    assert(JSON.stringify(fixture.payloads[0].messages).includes('[本轮提示词风格：润色]'));
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('直出 tool schema has no polishedPrompt field', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-direct-'));
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ tool: 'generation_context_submit', id: 'direct', args: { status: 'ready', operation: 'edit', prompt: 'White background', constraints: [], references: [{ resourceId: logo.resourceId, role: 'edit-target' }], question: '', reply: '' } }));
    const entry = await fixture.store.createSession('creation:direct');
    const input = { turnId: 'prepare', requestId: 'prepare', content: 'White background', userText: 'White background', generationPreparation: 'image', ...await fixture.store.generationSnapshot(entry, [logo], []) };
    const result = await fixture.store.wait(entry, await fixture.store.submit(entry, input));
    assert.equal(result.error, null, JSON.stringify(result));
    assert.equal('polishedPrompt' in result.generationContext, false);
    const tool = fixture.payloads[0].tools.find(item => item.function?.name === 'generation_context_submit');
    assert.equal('polishedPrompt' in tool.function.parameters.properties, false);
    assert(!JSON.stringify(fixture.payloads[0].messages).includes('[本轮提示词风格：润色]'));
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('a message that is not a generation request settles with a text reply and no generation context to run', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-not-generation-'));
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ tool: 'generation_context_submit', id: 'reply', args: { status: 'not_generation', operation: 'none', prompt: '', constraints: [], references: [], question: '', reply: '目前确定的主角是一只橘猫。' } }));
    const entry = await fixture.store.createSession('creation:not-generation');
    const input = { turnId: 'prepare', requestId: 'prepare', content: '你整理下上下文', userText: '你整理下上下文', generationPreparation: 'image', ...await fixture.store.generationSnapshot(entry, [], []) };
    const result = await fixture.store.wait(entry, await fixture.store.submit(entry, input));
    assert.equal(result.error, null, JSON.stringify(result));
    assert.equal(result.generationContext.status, 'not_generation');
    assert.equal(result.generationContext.reply, '目前确定的主角是一只橘猫。');
    assert.equal('prompt' in result.generationContext, false, 'a text reply carries nothing to generate');
    assert.equal(result.reply, '目前确定的主角是一只橘猫。');
    assert.deepEqual(result.contentParts.filter(part => part.type === 'text'), [{ type: 'text', id: 'generation-context', text: '目前确定的主角是一只橘猫。' }]);
    const tool = fixture.payloads[0].tools.find(item => item.function?.name === 'generation_context_submit');
    assert(tool.function.parameters.properties.status.enum.includes('not_generation'));
    assert(tool.function.parameters.required.includes('reply'));
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('the first plain request of a new conversation is still decided by the model', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-first-'));
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], (_body, count) => count === 1
      ? { tool: 'generation_context_submit', id: 'first', args: { status: 'ready', operation: 'create', prompt: '一只猫', constraints: [], references: [], question: '', reply: '' } } : undefined);
    const key = 'creation:first', entry = await fixture.store.createSession(key);
    const input = { turnId: 'prepare', requestId: 'prepare', content: '一只猫', userText: '一只猫', generationPreparation: 'image', ...await fixture.store.generationSnapshot(entry, [], []) };
    const record = await fixture.store.wait(entry, await fixture.store.submit(entry, input));
    assert.equal(record.error, null, JSON.stringify(record));
    assert(fixture.requests.length > 0, 'nothing to inherit is no reason to skip the decision');
    assert.equal(record.generationContext.status, 'ready'); assert.equal(record.generationContext.prompt, '一只猫');
    assert.equal('preparation' in record, false);
    assert.equal(fixture.completed.length, 1);
    const history = await fixture.store.history(key, entry.sessionId);
    assert.equal(history.turns.length, 1); assert.equal(history.turns[0].generationContext.status, 'ready');
    const next = await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'chat', content: '再说说' }));
    assert.equal(next.error, null);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('consecutive preparations send paired tool history before and after restart', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-preparation-history-'));
  const prompts = ['一只猫', '猫的颜色改成黑色，其他不变', '其他不变，窗外在下雨'];
  const payloads = [];
  const respond = body => {
    payloads.push(body);
    const calls = new Set();
    for (const message of body.messages) {
      for (const call of message.tool_calls || []) calls.add(call.id);
      if (message.role === 'tool' && !calls.has(message.tool_call_id)) {
        return { error: 'function_call_output requires item_reference ids matching each call_id on HTTP requests' };
      }
    }
    const index = payloads.length - 1;
    return { tool: 'generation_context_submit', id: 'prepare-' + index, args: { status: 'ready',
      operation: index ? 'edit' : 'create', prompt: prompts[index], constraints: [],
      references: index ? [{ resourceId: logo.resourceId, role: 'edit-target' }] : [], question: '', reply: '' } };
  };
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], respond);
    const key = 'creation:preparation-history';
    let entry = await fixture.store.createSession(key);
    const sessionId = entry.sessionId;
    for (let index = 0; index < prompts.length; index++) {
      if (index === 2) {
        await fixture.close(); fixture = null;
        fixture = await modelFixture(directory, 'astra', ['astra'], respond);
        entry = await fixture.store.ensureSession(key, sessionId);
      }
      const input = { turnId: 'prepare-' + index, requestId: 'prepare-' + index,
        content: [{ type: 'text', text: prompts[index] }], userText: prompts[index], generationPreparation: 'image',
        ...await fixture.store.generationSnapshot(entry, index ? [logo] : [], []) };
      const result = await fixture.store.wait(entry, await fixture.store.submit(entry, input));
      assert.equal(result.error, null, JSON.stringify(result));
      assert.equal(result.generationContext.prompt, prompts[index]);
      assert.equal(result.generationContext.operation, index ? 'edit' : 'create');
    }
    assert.equal(payloads.length, 3);
    for (const payload of payloads) {
      assert.equal(payload.messages.some(message => message.role === 'tool'), false);
      assert.equal(payload.messages.some(message => message.tool_calls?.length), false);
    }
    assert(payloads[2].messages.some(message => message.role === 'assistant' && message.content.includes('并不代表执行或生成成功')));
    // Projection changes only the outbound request; official tool results remain committed.
    const history = await entry.root.context({});
    const results = history.entries.flatMap(item => item.model || []).filter(message => message.role === 'toolResult' && message.toolName === 'generation_context_submit');
    assert.equal(results.length, 3);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('creation facts reach the task context section, not the user message', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-facts-'));
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra']);
    const entry = await fixture.store.createSession('creation:facts');
    const facts = [{ id: 'run-1', revision: 2, status: 'submitted', kind: 'image', taskIds: ['task-1'] }];
    const result = await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'chat', content: '刚才那张好了吗', userText: '刚才那张好了吗', creationFacts: facts }));
    assert.equal(result.error, null);
    const payload = fixture.payloads[0];
    const system = payload.messages.filter(m => m.role === 'system' || m.role === 'developer').map(m => JSON.stringify(m.content)).join('\n');
    const user = payload.messages.filter(m => m.role === 'user').map(m => JSON.stringify(m.content)).join('\n');
    assert(system.includes('task-1')); assert(!user.includes('task-1'));
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('an answered preparation question re-prepares the original text, never the answer', { timeout: 30000 }, async () => {
  const base = { userText: '把背景换成白色' };
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-clarified-'));
  const dog = { ...logo, resourceId: 'owned-dog', name: 'dog' };
  let fixture, seen;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], body => {
      seen = body;
      return { tool: 'generation_context_submit', id: 'submit', args: { status: 'ready', operation: 'edit', prompt: base.userText, constraints: [], references: [{ resourceId: dog.resourceId, role: 'edit-target' }], question: '', reply: '' } };
    });
    const entry = await fixture.store.createSession('creation:clarified');
    const content = [{ type: 'text', text: base.userText }, { type: 'text', text: '[用户对上一次准备提出的澄清问题的回答，仅用于确定参考素材、修改对象和操作类型，不得写进 prompt]\n问题：改哪张？\n回答：第二张' }];
    const input = { turnId: 'clarified', requestId: 'clarified', userText: base.userText, content, generationPreparation: 'image',
      generationClarification: { question: '改哪张？', answer: '第二张', fromTurnId: 'asked' }, ...await fixture.store.generationSnapshot(entry, [logo, dog], []) };
    const result = await fixture.store.wait(entry, await fixture.store.submit(entry, input));
    assert.equal(result.error, null, JSON.stringify(result));
    assert.equal(result.generationContext.rawPrompt, base.userText, 'the original request stays the prompt');
    assert(!result.generationContext.prompt.includes('第二张'), 'the answer never becomes prompt text');
    assert.equal(result.generationContext.references[0].resourceId, dog.resourceId);
    assert.deepEqual(result.generationClarification, input.generationClarification, 'the turn records which question it answered');
    assert(JSON.stringify(seen.messages).includes('回答：第二张'), 'the model sees the answer as material');
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('an explicit generation supersedes unanswered questions instead of being blocked by them', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-generation-release-'));
  let fixture, asked = false;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], () => {
      if (!asked) { asked = true; return { tool: 'creation_question', id: 'ask-format', args: { question: '竖版还是横版？', options: [{ label: '竖版' }, { label: '横版' }] } }; }
      return { text: JSON.stringify({ status: 'ready', operation: 'create', prompt: '一只橘猫趴在窗台上', constraints: [], references: [] }) };
    });
    const key = 'creation:generation-release', entry = await fixture.store.createSession(key);
    const asking = await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'ask', requestId: 'ask', content: '我要做一组猫的海报', userText: '我要做一组猫的海报' }));
    assert.equal(asking.questions.length, 1, JSON.stringify(asking));
    assert.equal(asking.workState, 'waiting_user');
    const snapshot = await fixture.store.generationSnapshot(entry, [], [], 'prepare');
    assert.equal(snapshot.releasedQuestions, 1);
    const [question] = (await entry.continuity.read()).questions;
    assert.equal(question.status, 'superseded');
    assert.equal(question.supersededBy, 'generation:prepare');
    const prepared = await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'prepare', requestId: 'prepare', content: '一只橘猫趴在窗台上', userText: '一只橘猫趴在窗台上',
      generationPreparation: 'image', ...snapshot }));
    assert.equal(prepared.error, null, JSON.stringify(prepared));
    assert.equal(prepared.generationContext.status, 'ready');
    // Nothing is left to release, and the superseded card can no longer be answered.
    assert.equal((await fixture.store.generationSnapshot(entry, [], [], 'again')).releasedQuestions, undefined);
    const answer = { turnId: 'ask', questionId: asking.questions[0].id, optionId: '1', text: '竖版' };
    await assert.rejects(async () => fixture.store.submit(entry, { turnId: 'late', requestId: 'late', content: '竖版', userText: '竖版', questionAnswer: answer }), { reason: 'creation_question_expired' });
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('a preparation answered in prose is asked once for the result tool, and the reminder stays out of later history', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-generation-nudge-'));
  const { GENERATION_CONTEXT_NUDGE } = await import('./conversation-context.mjs');
  const prose = '好的，我来为你画一只橘猫。';
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], (_body, index) => index === 1 ? { text: prose }
      : index === 2 ? { text: JSON.stringify({ status: 'ready', operation: 'create', prompt: '一只橘猫', constraints: [], references: [] }) } : { text: '收到' });
    const key = 'creation:generation-nudge', entry = await fixture.store.createSession(key);
    const prepared = await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'prepare', requestId: 'prepare', content: '一只橘猫', userText: '一只橘猫',
      generationPreparation: 'image', ...await fixture.store.generationSnapshot(entry, [], [], 'prepare') }));
    assert.equal(prepared.error, null, JSON.stringify(prepared));
    assert.equal(prepared.generationContext.status, 'ready');
    assert.equal(fixture.requests.length, 2);
    const nudged = fixture.payloads[1].messages.filter(message => message.role === 'user').at(-1);
    assert.ok(JSON.stringify(nudged.content).includes(GENERATION_CONTEXT_NUDGE.slice(0, 20)));
    assert.equal((await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'next', requestId: 'next', content: '继续', userText: '继续' }))).error, null);
    const later = JSON.stringify(fixture.payloads.at(-1).messages);
    assert.ok(!later.includes(GENERATION_CONTEXT_NUDGE.slice(0, 20)), later);
    assert.ok(!later.includes(prose), later);
    assert.ok(later.includes('此前仅完成媒体生成准备'));
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('a preparation that keeps answering in prose is asked only once, then fails as missing', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-generation-nudge-once-'));
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ text: '我直接用文字回答。' }));
    const entry = await fixture.store.createSession('creation:generation-nudge-once');
    const prepared = await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'prepare', requestId: 'prepare', content: '一只橘猫', userText: '一只橘猫',
      generationPreparation: 'image', ...await fixture.store.generationSnapshot(entry, [], [], 'prepare') }));
    assert.equal(prepared.errorReason, 'generation_context_missing', JSON.stringify(prepared));
    assert.equal(fixture.requests.length, 2);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});
