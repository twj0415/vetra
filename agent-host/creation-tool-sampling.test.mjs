import { test, expect } from 'bun:test';
import { runDurableNodeCases } from './durable-node-test-runner.mjs';

test('official text creation rejects media tools and preserves incomplete streams', async () => {
  expect(await runDurableNodeCases('./creation-tool-sampling-cases.mjs')).toContain('fail 0');
}, 60000);
