import { test, expect } from 'bun:test';
import { runDurableNodeCases } from './durable-node-test-runner.mjs';

test('tool parameter mode registers strict by default, honours compatible and rejects invalid values', async () => {
  expect(await runDurableNodeCases('./tool-parameter-mode-cases.mjs')).toContain('fail 0');
}, 30000);
