import { test, expect } from 'bun:test';
import { FAILED_INPUT_NOTE, failedInputTexts, projectFailedInputs } from './failed-inputs.mjs';
import { runDurableNodeCases } from './durable-node-test-runner.mjs';

const user = text => ({ role: 'user', content: [{ type: 'text', text }] });
const assistant = text => ({ role: 'assistant', content: [{ type: 'text', text }] });
const settled = (text, extra = {}) => ({ turnId: text, error: null, reply: '好的', retryInput: { content: [{ type: 'text', text }] }, ...extra });
const failed = (text, extra = {}) => settled(text, { error: '上游失败', reply: '', ...extra });
const unresolved = texts => new Map(texts.map(value => [value, true]));

test('only settled turns that failed without any answer count, until a later copy is answered', () => {
  const texts = failedInputTexts([
    failed('第一条'),
    failed('已停止', { cancelled: true }),
    failed('有部分回复', { reply: '我先回答一半' }),
    settled('正常'),
    { turnId: 'no-input', error: '失败', reply: '' },
    failed('提交原文', { retryInput: { submittedContent: '提交原文', content: '展示内容' } }),
    failed('重试成功'), settled('重试成功'),
  ]);
  expect([...texts]).toEqual([['第一条', true], ['提交原文', true], ['重试成功', false]]);
});

test('an unanswered failed input is marked as context instead of a question to answer', () => {
  const messages = [user('第一条：女主叫林晚'), user('第二条：换个话题')];
  const projected = projectFailedInputs(messages, { failedTexts: unresolved(['第一条：女主叫林晚']), activeText: '第二条：换个话题' });
  expect(projected[0].content).toEqual([{ type: 'text', text: FAILED_INPUT_NOTE }, { type: 'text', text: '第一条：女主叫林晚' }]);
  expect(projected[1]).toBe(messages[1]);
  // The official transcript is never mutated.
  expect(messages[0].content).toHaveLength(1);
});

test('a retry keeps its own copy and drops the stale failed one', () => {
  const messages = [user('第一条'), user('第二条'), assistant('好的'), user('第一条')];
  const projected = projectFailedInputs(messages, { failedTexts: unresolved(['第一条']), activeText: '第一条' });
  expect(projected.map(message => message.content[0].text)).toEqual(['第二条', '好的', '第一条']);
});

test('after an answered retry, later requests carry that input once and unmarked', () => {
  const messages = [user('第一条'), user('第二条'), assistant('好的'), user('第一条'), assistant('收到'), user('第三条')];
  const projected = projectFailedInputs(messages, { failedTexts: new Map([['第一条', false]]), activeText: '第三条' });
  expect(projected.map(message => message.content[0].text)).toEqual(['第二条', '好的', '第一条', '收到', '第三条']);
  expect(projected[2]).toBe(messages[3]);
});

test('the running turn and its supplements are left alone, and nothing changes without failures', () => {
  const messages = [user('第一条'), assistant('部分'), user('第一条'), user('补充：要竖版')];
  const projected = projectFailedInputs(messages, { failedTexts: unresolved(['第一条', '补充：要竖版']), activeText: '第一条' });
  expect(projected.slice(-2)).toEqual(messages.slice(-2));
  expect(projected).toHaveLength(3);
  const untouched = [user('第一条'), assistant('好的')];
  expect(projectFailedInputs(untouched, { failedTexts: new Map(), activeText: '第二条' })).toBe(untouched);
  expect(projectFailedInputs(untouched, { failedTexts: unresolved(['别的']), activeText: '第二条' })).toBe(untouched);
});

test('failed inputs reach later requests once, annotated, through the official Durable host', async () => {
  expect(await runDurableNodeCases('./failed-inputs-cases.mjs')).toContain('fail 0');
}, 60000);
