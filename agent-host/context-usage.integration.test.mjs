import { test, expect } from 'bun:test';
import { runDurableNodeCases } from './durable-node-test-runner.mjs';
test('上下文用量在官方 Durable 会话中随工具、压缩、重开及会话切换更新', async () => {
  expect(await runDurableNodeCases('./context-usage-cases.mjs')).toContain('fail 0');
}, 40000);
