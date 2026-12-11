import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BACKGROUND_CONTEXT as CTX } from '@earendil-works/chord/context';
import { modelFixture } from './test-support/durable-model-switch-probe.mjs';

test('active context telemetry survives tools, compaction, restart and session/model switches', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-context-usage-'));
  let summarizing = false;
  const respond = body => summarizing ? { text: 'Earlier conversation summarized.' } :
    body.messages.at(-1)?.role === 'tool' ? { text: 'Detailed reply. '.repeat(700) } :
    { tool: 'inspect', args: {}, id: 'inspect-' + body.messages.length };
  const hooks = { contextWindow: 128000, settings: { compaction: { reserveTokens: 1024, keepRecentTokens: 100, backgroundTokens: 0 } },
    buildTools: () => [{ name: 'inspect', description: 'Read fixture information', readOnly: true, parameters: { type: 'object', properties: {} },
      execute: async () => ({ content: [{ type: 'text', text: 'Fixture data. '.repeat(100) }] }) }] };
  let fixture = await modelFixture(directory, 'fixture', ['fixture', 'other'], respond, hooks);
  try {
    const entry = await fixture.store.createSession('canvas');
    const fresh = await fixture.store.history('canvas', entry.sessionId);
    assert.equal(fresh.contextUsage.contextWindow, 128000);
    assert.equal(fresh.contextUsage.usedTokens, null);
    const events = [];
    for (const id of ['first', 'second', 'third']) {
      const submission = await fixture.store.submit(entry, { turnId: id, requestId: id, userText: id, content: id });
      const result = await fixture.store.wait(entry, submission, { onEvent: event => events.push(event) });
      assert.equal(result.error, null);
      assert.ok(result.contextUsage.usedTokens > 0);
      assert.equal(result.contextUsage.contextWindow, 128000);
    }
    assert.ok(events.some(event => event.type === 'context_usage' && event.usage?.usedTokens > 0));
    const before = (await fixture.store.history('canvas', entry.sessionId)).contextUsage;
    summarizing = true;
    const compaction = await entry.root.compact(undefined, CTX);
    const compacted = await entry.harness.waitForTask(compaction, CTX);
    assert.equal(compacted.state.outcome.status, 'completed', JSON.stringify(compacted.state.outcome));
    await entry.harness.waitForIdle(CTX);
    const after = (await fixture.store.history('canvas', entry.sessionId)).contextUsage;
    assert.ok(after.usedTokens < before.usedTokens, `${after.usedTokens} should be less than ${before.usedTokens}`);
    await fixture.close();
    fixture = await modelFixture(directory, 'other', ['fixture', 'other'], respond, { ...hooks, contextWindow: 64000 });
    const restored = await fixture.store.history('canvas', entry.sessionId);
    assert.equal(restored.contextUsage.usedTokens, after.usedTokens);
    assert.equal(restored.contextUsage.contextWindow, 64000);
    assert.equal(restored.contextUsage.modelId, 'other');
    const next = await fixture.store.createSession('canvas');
    assert.notEqual(next.sessionId, entry.sessionId);
    assert.equal((await fixture.store.history('canvas', next.sessionId)).contextUsage.usedTokens, null);
  } finally {
    await fixture.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
