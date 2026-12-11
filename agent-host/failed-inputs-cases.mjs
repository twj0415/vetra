import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { modelFixture } from './test-support/durable-model-switch-probe.mjs';
import { durableRetryInput } from './durable-session-owner.mjs';
import { FAILED_INPUT_NOTE } from './failed-inputs.mjs';

const userTexts = payload => (payload.messages || []).filter(message => message.role === 'user').map(message => JSON.stringify(message.content));
const count = (payload, text) => userTexts(payload).filter(item => item.includes(text)).length;

test('an upstream failure leaves its input as annotated context, and a retry sends it once', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-failed-input-'));
  let fixture;
  try {
    fixture = await modelFixture(directory, 'astra', ['astra'], (_body, index) => index === 1 ? { error: 'upstream queue full', status: 503 } : { text: '好的' });
    const entry = await fixture.store.createSession('creation:failed-input');
    const submit = async input => fixture.store.wait(entry, await fixture.store.submit(entry, input));
    const first = await submit({ turnId: 't1', requestId: 't1', content: '第一条：女主叫林晚', userText: '第一条：女主叫林晚' });
    assert.ok(first.error, JSON.stringify(first));
    const second = await submit({ turnId: 't2', requestId: 't2', content: '第二条：换个话题', userText: '第二条：换个话题' });
    assert.equal(second.error, null, JSON.stringify(second));
    let payload = fixture.payloads.at(-1);
    assert.equal(count(payload, '第一条'), 1);
    assert.ok(userTexts(payload).find(item => item.includes('第一条')).includes(FAILED_INPUT_NOTE));
    assert.ok(!userTexts(payload).find(item => item.includes('第二条')).includes(FAILED_INPUT_NOTE));
    const retried = await submit(durableRetryInput([first], { turnId: 't1-retry', requestId: 't1-retry', retryOfTurnId: first.turnId }));
    assert.equal(retried.error, null, JSON.stringify(retried));
    payload = fixture.payloads.at(-1);
    assert.equal(count(payload, '第一条'), 1, userTexts(payload).join(' | '));
    assert.ok(!userTexts(payload).find(item => item.includes('第一条')).includes(FAILED_INPUT_NOTE));
    // Once the retry was answered, later requests keep that input once and plain.
    assert.equal((await submit({ turnId: 't3', requestId: 't3', content: '第三条：继续', userText: '第三条：继续' })).error, null);
    payload = fixture.payloads.at(-1);
    assert.equal(count(payload, '第一条'), 1, userTexts(payload).join(' | '));
    assert.ok(!JSON.stringify(payload.messages).includes(FAILED_INPUT_NOTE));
  } finally {
    await fixture?.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
