import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { providerRegistration } from './canvas-turn.mjs';
import { generationContextSamplingFailure, preparationStreamArgs, withToolParameterMode } from './tool-parameter-mode.mjs';
import { durableRetryInput } from './durable-session-owner.mjs';
import { modelFixture } from './test-support/durable-model-switch-probe.mjs';

const prompt = '一只狗';
const ready = { status: 'ready', operation: 'create', prompt, constraints: [], references: [], question: '', reply: '' };
async function prepare(fixture, entry, turnId = 'prepare', extra = {}) {
  return fixture.store.wait(entry, await fixture.store.submit(entry, { turnId, requestId: turnId, content: prompt,
    userText: prompt, generationPreparation: 'image', ...await fixture.store.generationSnapshot(entry, [], []), ...extra }));
}

test('production registration defaults to strict and maps all three SDK adapters', () => {
  for (const api of ['openai-completions', 'openai-responses', 'anthropic-messages']) {
    const key = api === 'anthropic-messages' ? 'supportsStrictTools' : 'supportsStrictMode';
    for (const mode of [undefined, 'strict', 'compatible']) {
      const registration = providerRegistration({ api, modelId: 'synthetic', maxTokens: 100, contextWindow: 10000, toolParameterMode: mode });
      assert.deepEqual(registration.models[0].compat, { [key]: mode !== 'compatible' });
    }
  }
  assert.throws(() => providerRegistration({ api: 'openai-completions', toolParameterMode: 'automatic' }), { reason: 'model_tool_parameter_mode_invalid' });
});

test('request registry follows the active turn pin without mutating registered models', () => {
  const model = { api: 'openai-completions', compat: { supportsStrictMode: true, other: 1 } };
  let mode = 'compatible';
  const provider = withToolParameterMode({ getModels: () => [model], getAllModels: () => [model] }, () => mode);
  assert.equal(provider.getModels()[0].compat.supportsStrictMode, false);
  mode = 'strict';
  assert.equal(provider.getAllModels()[0].compat.supportsStrictMode, true);
  assert.equal(model.compat.supportsStrictMode, true);
});

test('strict failures separate local registration, schema rejection, and upstream refusal', () => {
  assert.equal(generationContextSamplingFailure('Tool "generation_context_submit" requires JSON-schema constrained sampling, but strict tools are unsupported.').errorReason, 'generation_context_strict_unavailable');
  assert.equal(generationContextSamplingFailure('400 Invalid schema for function generation_context_submit').errorReason, 'generation_context_schema_unsupported');
  assert.equal(generationContextSamplingFailure('400 Unknown parameter: tools[0].function.strict').errorReason, 'generation_context_strict_unsupported');
  assert.equal(generationContextSamplingFailure('401 Invalid API key'), null);
  assert.equal(generationContextSamplingFailure('connection reset'), null);
  assert.equal(generationContextSamplingFailure('model does not support tools'), null);
  assert.equal(generationContextSamplingFailure('400 tool_choice is not supported for this model').errorReason, 'generation_context_tool_choice_unsupported');
});

test('a strict preparation request forces its result tool; other requests stay unchanged', () => {
  const tool = 'generation_context_submit';
  const context = { messages: [], tools: [{ name: tool }] };
  const options = { signal: 'kept' };
  const forced = (api, input, ctx = context) => preparationStreamArgs([{ api }, ctx, options], input, tool)[2].toolChoice;
  assert.deepEqual(forced('openai-completions', { generationPreparation: 'image' }), { type: 'function', function: { name: tool } });
  assert.deepEqual(forced('openai-responses', { generationPreparation: 'video', toolParameterMode: 'strict' }), { type: 'function', name: tool });
  // Anthropic rejects a forced tool while thinking; compatible mode sends the plainest request.
  assert.equal(forced('anthropic-messages', { generationPreparation: 'image' }), undefined);
  assert.equal(forced('openai-completions', { generationPreparation: 'image', toolParameterMode: 'compatible' }), undefined);
  // Text turns and requests without the result tool (compaction) are not forced.
  assert.equal(forced('openai-completions', {}), undefined);
  assert.equal(forced('openai-completions', { generationPreparation: 'image' }, { messages: [], tools: [] }), undefined);
  assert.equal(preparationStreamArgs([{ api: 'openai-completions' }, context, options], {}, tool)[2], options);
  assert.deepEqual(preparationStreamArgs([{ api: 'openai-completions' }, { messages: [] }, options],
    { generationPreparation: 'image' }, tool, [tool])[2].toolChoice,
  { type: 'function', function: { name: tool } });
  assert.equal(preparationStreamArgs([{ api: 'openai-completions' }, { messages: [] }, options],
    { generationPreparation: 'image' }, tool, [])[2], options);
});

test('compatible generation still uses a result tool and validates resource ownership', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-compatible-'));
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ text: JSON.stringify(ready) }), { toolParameterMode: 'compatible' });
    const entry = await fixture.store.createSession('creation:compatible');
    const result = await prepare(fixture, entry);
    assert.equal(result.error, null);
    assert.equal(result.toolParameterMode, 'compatible');
    assert.equal(result.generationContext.rawPrompt, prompt);
    assert.equal(fixture.payloads[0].tools[0].function.strict, undefined);
    assert.equal(fixture.payloads[0].tools[0].function.name, 'generation_context_submit');
    await fixture.close(); fixture = null;
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ text: JSON.stringify({ ...ready, operation: 'edit', references: [{ resourceId: 'foreign', role: 'edit-target' }] }) }), { toolParameterMode: 'compatible' });
    const reopened = await fixture.store.ensureSession('creation:compatible', entry.sessionId);
    const rejected = await prepare(fixture, reopened, 'invalid-reference');
    assert.equal(rejected.errorReason, 'generation_context_invalid_reference');
    assert.equal(rejected.generationContext, undefined);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('schema rejection does not downgrade; saving compatible makes an explicit retry work', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-strict-retry-'));
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ error: 'Invalid schema for function generation_context_submit' }));
    const entry = await fixture.store.createSession('creation:strict-retry');
    const rejected = await prepare(fixture, entry, 'strict', { toolParameterMode: 'compatible' });
    assert.equal(rejected.toolParameterMode, 'strict');
    assert.equal(rejected.errorReason, 'generation_context_schema_unsupported');
    assert.equal(rejected.generationContext, undefined);
    assert.equal(fixture.requests.length, 1);
    assert.equal(fixture.payloads[0].tools[0].function.strict, true);
    await fixture.close(); fixture = null;
    fixture = await modelFixture(directory, 'astra', ['astra'], () => ({ text: JSON.stringify(ready) }), { toolParameterMode: 'compatible' });
    const reopened = await fixture.store.ensureSession('creation:strict-retry', entry.sessionId);
    const retry = durableRetryInput([rejected], { turnId: 'retry', requestId: 'retry', retryOfTurnId: rejected.turnId });
    const result = await fixture.store.wait(reopened, await fixture.store.submit(reopened, retry));
    assert.equal(result.error, null);
    assert.equal(result.toolParameterMode, 'compatible');
    assert.equal(fixture.payloads[0].tools[0].function.strict, undefined);
    assert.equal((await fixture.store.history('creation:strict-retry', entry.sessionId)).turns.length, 1);
  } finally { await fixture?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});
