import { test, expect } from 'bun:test';
import { runDurableNodeCases } from './durable-node-test-runner.mjs';

test('thinking retrieval uses official Durable storage and remains scoped to its turn', async () => {
  expect(await runDurableNodeCases('./durable-thinking-cases.mjs')).toContain('fail 0');
}, 70000);
