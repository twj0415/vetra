import { test, expect } from 'bun:test';
import { runDurableNodeCases } from './durable-node-test-runner.mjs';

test('context continuity keeps user constraints, work items, questions and compaction through the official Durable host', async () => {
  expect(await runDurableNodeCases('./context-continuity-cases.mjs')).toContain('fail 0');
}, 30000);
