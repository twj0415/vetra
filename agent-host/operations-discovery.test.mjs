import { expect, test } from 'bun:test';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hostToken = 'synthetic-discovery-token';

// 业务工具在会话打开时装配。能力发现失败时打开的会话会一直没有画布/创作工具，
// 所以宿主必须在发现成功之前拒绝会打开会话的请求，并在下一次请求时重试，而不是带着空工具集运行。
test('真实宿主：能力发现失败时拒绝打开会话并在下次请求重试，成功后不再重复发现', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'vetra operations discovery '));
  let child, log = '', discoveryRequests = 0, failing = true;
  const listen = (server) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });
  const ops = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/ops') {
      discoveryRequests += 1;
      if (failing) { res.writeHead(500).end(JSON.stringify({ code: 500, reason: 'ops_down' })); return; }
      res.end(JSON.stringify({ code: 0, data: { ops: [{ id: 'canvas.get', summary: 'Read', readOnly: true, scope: 'canvas', params: { type: 'object', properties: { canvasId: { type: 'string' } }, required: ['canvasId'] } }] } }));
      return;
    }
    res.end(JSON.stringify({ code: 0, data: {} }));
  });
  try {
    const opsPort = await listen(ops);
    const reservation = createServer();
    const port = await listen(reservation);
    await new Promise((resolve) => reservation.close(resolve));
    const base = `http://127.0.0.1:${port}`;
    child = spawn('node', [path.join(root, 'agent-host/server.mjs')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: {
      ...process.env, VETRA_AGENT_DATA_DIR: directory, VETRA_AGENT_HOST_TOKEN: hostToken, VETRA_AGENT_PORT: String(port),
      VETRA_AGENT_LISTEN_FD: '0', VETRA_AGENT_LIFETIME_STDIN: '0', VETRA_AGENT_INSTANCE_NONCE: '',
      VETRA_OPS_URL: `http://127.0.0.1:${opsPort}/api`, VETRA_AGENT_API: 'openai-completions', VETRA_AGENT_MODEL: 'synthetic',
      VETRA_AGENT_API_KEY: 'synthetic-only', VETRA_AGENT_BASE_URL: 'http://127.0.0.1:9/v1',
    } });
    child.stdout.on('data', (chunk) => { log += chunk; });
    child.stderr.on('data', (chunk) => { log += chunk; });
    for (let i = 0; ; i++) {
      if (child.exitCode !== null) throw new Error('host exited: ' + log);
      if (i > 200) throw new Error('host did not start: ' + log);
      try { if ((await fetch(base + '/health', { signal: AbortSignal.timeout(500) })).ok) break; } catch { /* not listening yet */ }
      await delay(50);
    }
    const openSession = async () => {
      const response = await fetch(base + '/sessions', { method: 'POST', signal: AbortSignal.timeout(20000),
        headers: { 'content-type': 'application/json', 'X-vetra-Agent-Token': hostToken }, body: JSON.stringify({ runtimeKey: 'canvas-discovery' }) });
      const text = await response.text();
      let payload = null; try { payload = JSON.parse(text); } catch { payload = text; }
      return { status: response.status, payload, admission: response.headers.get('x-vetra-turn-admission') };
    };

    // 发现一直失败：每次请求都被明确拒绝，并且每次都重新尝试发现（不缓存失败）。
    const startupAttempts = discoveryRequests;
    expect(startupAttempts).toBeGreaterThanOrEqual(1);
    const first = await openSession();
    expect(first.status).toBe(503);
    expect(first.payload.reason).toBe('operations_unavailable');
    expect(first.admission).toBe('rejected');
    const afterFirst = discoveryRequests;
    expect(afterFirst).toBeGreaterThan(startupAttempts);
    const second = await openSession();
    expect(second.status).toBe(503);
    expect(discoveryRequests).toBeGreaterThan(afterFirst);
    // 健康检查不依赖能力发现，状态探测在发现失败期间仍然可用。
    expect((await fetch(base + '/health')).status).toBe(200);

    // 能力恢复：下一次请求就能成功，不需要重启宿主。
    failing = false;
    const recovered = await openSession();
    expect(recovered.status).toBe(200);
    expect(typeof recovered.payload.sessionId).toBe('string');

    // 发现成功之后不再重复发现。
    const afterRecovery = discoveryRequests;
    expect((await openSession()).status).toBe(200);
    expect((await openSession()).status).toBe(200);
    expect(discoveryRequests).toBe(afterRecovery);
  } finally {
    if (child && child.exitCode === null) {
      const exited = new Promise((resolve) => child.once('close', resolve));
      child.kill('SIGTERM');
      await Promise.race([exited, delay(3000)]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    if (ops.listening) { ops.closeAllConnections(); await new Promise((resolve) => ops.close(resolve)); }
    rmSync(directory, { recursive: true, force: true });
  }
}, 60000);
