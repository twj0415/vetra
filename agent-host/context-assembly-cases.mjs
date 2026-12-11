import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SYSTEM_PROMPT } from './system-prompt.mjs';
import { CREATION_SYSTEM_PROMPT } from './creation-system-prompt.mjs';
import { modelFixture } from './test-support/durable-model-switch-probe.mjs';

for (const [profile, prompt] of [['creation', CREATION_SYSTEM_PROMPT], ['canvas', SYSTEM_PROMPT]]) {
  test(`${profile} model requests retain identity and rules across turns and reopen`, { timeout: 30000 }, async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), `vetra-${profile}-prompt-`));
    const key = profile === 'creation' ? 'creation:prompt-identity' : 'canvas-prompt-identity';
    let fixture;
    try {
      fixture = await modelFixture(directory, 'fixture', ['fixture']);
      let entry = await fixture.store.ensureSession(key);
      const submitAndCheck = async turnId => {
        const count = fixture.payloads.length;
        const submission = await fixture.store.submit(entry, { turnId, content: '你是谁？' });
        const result = await fixture.store.wait(entry, submission);
        assert.equal(result.error, null, JSON.stringify(result));
        assert.equal(fixture.payloads.length, count + 1);
        const instructions = fixture.payloads[count].messages
          .filter(message => message.role === 'system' || message.role === 'developer')
          .map(message => typeof message.content === 'string' ? message.content : JSON.stringify(message.content)).join('\n');
        const identity = prompt.split('\n')[0];
      assert(instructions.includes(identity + '\n'), `${profile} identity is missing from the model request`);
        assert.equal(instructions.split(identity).length, 2);
        for (const rule of prompt.split('\n')) assert(instructions.includes(rule), `Missing configured rule: ${rule}`);
      };
      await submitAndCheck('first');
      await submitAndCheck('followup');
      const sessionId = entry.sessionId;
      await fixture.close();
      fixture = undefined;
      fixture = await modelFixture(directory, 'fixture', ['fixture']);
      entry = await fixture.store.ensureSession(key, sessionId);
      await submitAndCheck('reopened');
    } finally {
      await fixture?.close();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
}
