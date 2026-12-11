import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { modelFixture } from './test-support/durable-model-switch-probe.mjs';

test('thinking reads host turns, matches history IDs and survives restart without switching sessions', { timeout: 60000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-thinking-'));
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], (_body, index) => ({ text: `reply ${index}`, thinking: `本轮思考 ${index}` }));
    let entry = await fixture.store.createSession('canvas');
    const sessionId = entry.sessionId;
    for (const id of ['first', 'second']) {
      await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: id, requestId: id, userText: id, content: id }));
    }
    const history = await fixture.store.history('canvas', sessionId);
    for (const [index, turn] of history.turns.entries()) {
      const thinking = await fixture.store.thinking('canvas', sessionId, turn.turnId);
      assert.equal(thinking.truncated, false);
      assert.deepEqual(thinking.parts.map(part => part.id), turn.contentParts.filter(part => part.type === 'thinking').map(part => part.id));
      assert.deepEqual(thinking.parts.map(part => part.text), [`本轮思考 ${index + 1}`]);
    }
    await assert.rejects(fixture.store.thinking('canvas', sessionId, 'missing'), { reason: 'turn_not_found' });
    await fixture.close(); fixture = null;
    fixture = await modelFixture(directory, 'astra', ['astra']);
    entry = await fixture.store.ensureSession('canvas', sessionId);
    const current = await fixture.store.createSession('canvas');
    current.busy = true;
    try {
      const result = await fixture.store.thinking('canvas', sessionId, 'first');
      assert.equal(result.parts[0].text, '本轮思考 1');
      assert.equal(fixture.store.sessions.get('canvas'), current);
    } finally { current.busy = false; }
  } finally {
    await fixture?.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
