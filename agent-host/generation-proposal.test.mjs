import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generationProposal } from './generation-proposal.mjs';
import { modelFixture } from './test-support/durable-model-switch-probe.mjs';

const cleanup = directory => { try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (error) { if (error.code !== 'EBUSY' && error.code !== 'EPERM') throw error; } };

test('generation proposals validate kind, title and prompt', () => {
  assert.deepEqual(generationProposal('p1', { kind: 'image', title: ' 雨夜街头 ', prompt: ' 霓虹灯下的雨夜街道 ' }),
    { id: 'p1', type: 'creation_generation', kind: 'image', title: '雨夜街头', prompt: '霓虹灯下的雨夜街道' });
  for (const args of [{ kind: 'audio', title: 't', prompt: 'p' }, { kind: 'image', title: '', prompt: 'p' }, { kind: 'video', title: 't', prompt: ' ' }, { kind: 'image', title: 't'.repeat(61), prompt: 'p' }, { kind: 'image', title: '🎬'.repeat(61), prompt: 'p' }]) {
    assert.throws(() => generationProposal('p', args), { reason: 'invalid_generation_proposal' });
  }
  // Lengths are code points, as in the tool schema: 60 emoji are 120 UTF-16 units.
  assert.equal(generationProposal('p2', { kind: 'image', title: '🎬'.repeat(60), prompt: '😀'.repeat(4000) }).title, '🎬'.repeat(60));
});

test('generation proposals carry intent options, never model values', () => {
  assert.deepEqual(generationProposal('p1', { kind: 'image', title: '海报', prompt: '雨夜街道', options: { aspectRatio: '9:16', quality: 'high' } }).options,
    { aspectRatio: '9:16', quality: 'high' });
  assert.deepEqual(generationProposal('p2', { kind: 'video', title: '镜头', prompt: '雨夜', options: { aspectRatio: '16:9', seconds: 8 } }).options,
    { aspectRatio: '16:9', seconds: 8 });
  assert.equal('options' in generationProposal('p3', { kind: 'image', title: 't', prompt: 'p', options: {} }), false, 'empty options are dropped');
  for (const options of [{ aspectRatio: '8K' }, { quality: '4k' }, { seconds: 5 }, { resolution: '1080p' }, []]) {
    assert.throws(() => generationProposal('p', { kind: 'image', title: 't', prompt: 'p', options }), { reason: 'invalid_generation_proposal' });
  }
  assert.throws(() => generationProposal('p', { kind: 'video', title: 't', prompt: 'p', options: { seconds: 2.5 } }), { reason: 'invalid_generation_proposal' });
});

test('a text turn returns generation proposals without admitting any task', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-generation-proposal-'));
  let calls = 0, offered = false;
  let fixture = await modelFixture(directory, 'fixture', ['fixture'], body => {
    calls++;
    if (calls === 1) {
      offered = body.tools.some(tool => tool.function?.name === 'generation_propose');
      return { tool: 'generation_propose', id: 'proposal-1', args: { kind: 'image', title: '雨夜街头', prompt: '霓虹灯下的雨夜街道，湿润路面倒映灯光', options: { aspectRatio: '9:16' } } };
    }
    return { text: '已整理好方案，点击卡片即可去生成。' };
  });
  try {
    const entry = await fixture.store.ensureSession('creation:proposal');
    const record = await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'turn-1', requestId: 'request-1', userText: '帮我做张雨夜海报', content: '帮我做张雨夜海报' }));
    assert.equal(offered, true, 'creation text turns offer generation_propose');
    assert.equal(record.error, null, JSON.stringify(record));
    // The id is the host's tool task id, stable across replay; only its shape matters here.
    assert.equal(record.generationProposals.length, 1);
    const [{ id, ...proposal }] = record.generationProposals;
    assert(id);
    assert.deepEqual(proposal, { type: 'creation_generation', kind: 'image', title: '雨夜街头', prompt: '霓虹灯下的雨夜街道，湿润路面倒映灯光', options: { aspectRatio: '9:16' } });
    assert.deepEqual(record.proposals, [], 'canvas proposals stay separate');
    const next = await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'turn-2', requestId: 'request-2', userText: '谢谢', content: '谢谢' }));
    assert.deepEqual(next.generationProposals, [], 'proposals do not leak into the next turn');
    const sessionId = entry.sessionId;
    await fixture.close(); fixture = await modelFixture(directory, 'fixture', ['fixture']);
    const history = await fixture.store.history('creation:proposal', sessionId);
    assert.equal(history.turns[0].generationProposals[0].title, '雨夜街头');
    assert.deepEqual(history.turns[0].generationProposals[0].options, { aspectRatio: '9:16' }, 'options survive history replay');
  } finally { await fixture.close(); cleanup(directory); }
});

test('canvas sessions never offer generation_propose', { timeout: 30000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-generation-proposal-canvas-'));
  let offered;
  const fixture = await modelFixture(directory, 'fixture', ['fixture'], body => { offered = body.tools?.some(tool => tool.function?.name === 'generation_propose'); return { text: 'ok' }; });
  try {
    const entry = await fixture.store.ensureSession('canvas-proposal');
    await fixture.store.wait(entry, await fixture.store.submit(entry, { turnId: 'turn-1', requestId: 'request-1', userText: 'hi', content: 'hi' }));
    assert.equal(offered, false);
  } finally { await fixture.close(); cleanup(directory); }
});
