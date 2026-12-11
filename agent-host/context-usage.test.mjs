import { test, expect } from 'bun:test';
import { contextUsage } from './context-usage.mjs';
const model = { id: 'fixture', contextWindow: 128000, maxTokens: 16384 };
const user = (text, timestamp = 1) => ({ role: 'user', content: text, timestamp });
const assistant = (tokens, timestamp) => ({ role: 'assistant', content: [{type: 'text', text: 'answer'}], timestamp, stopReason: 'stop',
  usage: { input: tokens - 40, output: 40, cacheRead: 0, cacheWrite: 0, totalTokens: tokens } });
test('empty context is unknown, configured capacity stays available', () => {
  expect(contextUsage({ messages: [] }, model, 's')).toEqual({ sessionId: 's', modelId: 'fixture', contextWindow: 128000, usedTokens: null, outputReserveTokens: 16384, estimated: true });
});
test('latest request usage replaces previous spend, cached tokens remain in context', () => {
  const last = assistant(2000, 4); last.usage = { input: 100, output: 100, cacheRead: 1800, cacheWrite: 0, totalTokens: 2000 };
  expect(contextUsage({ messages: [user('first'), assistant(1000, 2), user('second', 3), last, user('1234567', 5)] }, model, 's').usedTokens).toBe(2002);
});
test('new compacted prefix invalidates old usage and estimates the smaller active context', () => {
  const old = assistant(90000, 2);
  const compacted = { messages: [{role: 'system', content: 'summary', timestamp: 10}, old, user('1234567', 3)] };
  expect(contextUsage(compacted, model, 's').usedTokens).toBeLessThan(100);
});
test('configured model limits do not follow usage totals', () => {
  expect(contextUsage({ messages: [user('1234567')] }, { ...model, contextWindow: 32768, maxTokens: 8192 }, 'other')).toMatchObject({ sessionId: 'other', usedTokens: 2, contextWindow: 32768, outputReserveTokens: 8192 });
});
