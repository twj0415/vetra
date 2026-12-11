// Real host and official SDK, with temporary data and loopback fixtures only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = path.resolve(process.argv[2] || '.');
const config = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : null;
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-creation-chat-'));
const token = config?.hostToken || 'fixture-creation-token';
const runtimeKey = config?.runtimeKey || 'creation:fixture-owned-chat';
let child, log = '', requests = 0, completed = 0, failedPreparations = 0, expectToolResult = false;
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const provider = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (config?.attachment && requests === 0) {
    const parts = request.messages.flatMap(message => Array.isArray(message.content) ? message.content : []);
    assert(parts.some(part => part.type === 'image_url' && part.image_url?.url === config.imageData), 'real owned PNG bytes did not reach the model as base64');
  }
  requests++;
  const hasDraftRead = (request.tools || []).some(tool => (tool.function?.name || tool.name) === 'creation_draft_get');
  const draftTool = config?.exerciseDrafts && hasDraftRead && !expectToolResult;
  if (expectToolResult) {
    const result = request.messages.filter(message => message.role === 'tool').at(-1);
    assert(result, 'model did not receive a tool result');
    assert(!/operation_failed|unexpected end of JSON|\[error\]/.test(JSON.stringify(result)), JSON.stringify(result));
  }
  expectToolResult = Boolean(draftTool);
  let delta = { role: 'assistant', content: 'Creation reply complete.' };
  if (config?.preparationPrompt) {
    // A preparation offers only its result tool and forces the call, so a model
    // cannot spend a whole request answering in prose first.
    const tool = 'generation_context_submit';
    assert.deepEqual((request.tools || []).map(item => item.function?.name || item.name), [tool]);
    assert.deepEqual(request.tool_choice, { type: 'function', function: { name: tool } });
    const user = request.messages.filter(message => message.role === 'user').at(-1);
    const text = typeof user?.content === 'string' ? user.content : user?.content?.filter(part => part.type === 'text').map(part => part.text).join('');
    assert.equal(text, config.preparationPrompt, 'preparation user input contains internal instructions');
    assert(request.messages.some(message => message.role === 'system' && JSON.stringify(message.content).includes(`只提供 ${tool} 一个工具`)));
    const args = { status: 'ready', operation: 'create', prompt: text, constraints: [], references: [], question: '', reply: '' };
    delta = { role: 'assistant', tool_calls: [{ index: 0, id: `context-call-${requests}`, type: 'function', function: { name: tool, arguments: JSON.stringify(args) } }] };
  }
  if (draftTool) {
    const name = 'creation_draft_get';
    assert(!request.tools.some(tool => tool.function.name === 'creation_draft_upsert'), 'chat exposed generation writes');
    assert(request.tools.some(tool => (tool.function?.name || tool.name) === name), `missing official tool ${name}`);
    const args = { conversationId: config.conversationId };
    delta = { role: 'assistant', tool_calls: [{ index: 0, id: `draft-call-${requests}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] };
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const choice of [
    { index: 0, delta, finish_reason: null },
    { index: 0, delta: {}, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' },
  ]) res.write('data: ' + JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', choices: [choice] }) + '\n\n');
  res.end('data: [DONE]\n\n');
});
const ops = createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  if (req.url === '/api/ops/media.overview') { res.writeHead(412); res.end(JSON.stringify({code:412,reason:'media_probe_failed',msg:'fixture decoder unavailable'})); return; }
  if (req.url.startsWith('/api/assistant/runtime/turns/')) {
    if (req.url.endsWith('/complete')) completed++;
    res.end(JSON.stringify({ code: 0, data: { turnId: req.url.split('/')[5], runtimeKey, canvasId: '', open: true, permissionMode: 'canvas' } }));
  } else res.end(JSON.stringify({ code: 0, data: { ops: [], items: [] } }));
});
try {
  await listen(provider); await listen(ops);
  const reservation = createServer();
  const port = await listen(reservation); await new Promise(resolve => reservation.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [path.join(root, 'agent-host/server.mjs')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: {
    ...process.env, VETRA_AGENT_PORT: String(port), VETRA_AGENT_LISTEN_FD: '0', VETRA_AGENT_LIFETIME_STDIN: '0',
    VETRA_AGENT_INSTANCE_NONCE: '', VETRA_AGENT_DATA_DIR: directory, VETRA_AGENT_HOST_TOKEN: token,
    VETRA_AGENT_API_KEY: 'fixture', VETRA_AGENT_MODEL: 'fixture', VETRA_AGENT_API: 'openai-completions',
    VETRA_AGENT_BASE_URL: `http://127.0.0.1:${provider.address().port}/v1`, VETRA_OPS_URL: config?.backend || `http://127.0.0.1:${ops.address().port}/api`,
    VETRA_AGENT_TOTAL_REQUEST_BUDGET: '0',
  } });
  child.stdout.on('data', data => { log += data; }); child.stderr.on('data', data => { log += data; });
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error(log);
    try { ready = (await fetch(base + '/health', { signal: AbortSignal.timeout(200) })).ok; } catch {}
    if (ready) break;
    await delay(100);
  }
  assert(ready, log);
  const headers = { 'content-type': 'application/json', 'X-vetra-Agent-Token': token };
  if (!config) {
    const failed = await fetch(base+'/chat', {method:'POST',headers,body:JSON.stringify({runtimeKey,scope:{kind:'creation',id:'fixture'},message:'reference',turnId:'failed-image-turn',attachments:[{kind:'image',assetId:'image',resourceId:'resource'}]})});
    const payload = await failed.text();
    assert.equal(failed.status,200,payload+log);
    const terminal = payload.trim().split('\n').map(JSON.parse).find(event=>event.type==='turn_end');
    assert.equal(terminal?.errorReason,'media_probe_failed',payload);
    assert.equal(requests,0,'preparation failure invoked the model');
    assert.equal(completed,1);
    const history = await fetch(base+'/history?runtimeKey='+encodeURIComponent(runtimeKey),{headers}).then(response=>response.json());
    assert.equal(history.turns.at(-1)?.errorReason,'media_probe_failed');
    assert.equal(history.active,null);
    const replay = await fetch(base+'/chat', {method:'POST',headers,body:JSON.stringify({runtimeKey,scope:{kind:'creation',id:'fixture'},message:'reference',turnId:'failed-image-turn',attachments:[{kind:'image',assetId:'image',resourceId:'resource'}]})});
    const replayed = (await replay.text()).trim().split('\n').map(JSON.parse).find(event=>event.type==='turn_end');
    assert.equal(replayed?.completedAt,terminal.completedAt);
    assert.equal(requests,0,'failed request replay invoked the model');
    assert.equal((await fetch(base+'/history?runtimeKey='+encodeURIComponent(runtimeKey),{headers}).then(response=>response.json())).turns.length,1);
    failedPreparations += 2;
  }
  if (config?.preparationPrompt) {
    const empty = await fetch(base + '/chat', { method: 'POST', headers, body: JSON.stringify({ runtimeKey, message: ' \t\r\n', turnId: config.turnId }) });
    assert.equal(empty.status, 400);
    assert.equal(requests, 0, 'blank input reached the model');
  }
  const initialHistory = fetch(base + '/history?runtimeKey=' + encodeURIComponent(runtimeKey), { headers }).then(response => response.json());
  const pendingChat = fetch(base + '/chat', { method: 'POST', headers,
    body: JSON.stringify({ runtimeKey, scope: { kind: 'creation', id: config?.conversationId || 'fixture' }, message: config?.preparationPrompt || 'Hello', turnId: config?.turnId || 'fixture-turn', ...(config?.preparationPrompt ? { generationPreparation: config.preparationKind } : {}), ...(config?.attachment ? {attachments:[config.attachment]} : {}) }), signal: AbortSignal.timeout(15000) });
  let probing = true;
  const reads = (async () => {
    while (probing) {
      const response = await fetch(base + '/history?runtimeKey=' + encodeURIComponent(runtimeKey), { headers });
      assert.equal(response.status, 200, await response.text());
      await delay(2);
    }
  })();
  const response = await pendingChat;
  const text = await response.text();
  probing = false; await reads;
  await initialHistory;
  assert.equal(response.status, 200, text + log);
  const events = text.trim().split('\n').map(JSON.parse);
  const end = events.find(event => event.type === 'turn_end');
  assert(end, text + log);
  assert.equal(end.error, null, JSON.stringify(end));
  if (config?.preparationPrompt) {
    assert.equal(end.userText, config.preparationPrompt);
    assert.equal(end.generationContext?.rawPrompt, config.preparationPrompt);
    assert.equal(end.generationContext?.prompt, config.preparationPrompt.trim());
    const history = await fetch(base + '/history?runtimeKey=' + encodeURIComponent(runtimeKey), { headers }).then(response => response.json());
    assert.equal(history.active, null);
    assert.equal(history.turns.at(-1)?.generationContext?.rawPrompt, config.preparationPrompt);
    // Even with nothing to decide the model judges the request: in image mode a
    // greeting such as "你好" must stay a text reply, never a paid generation.
    // The forced result tool keeps that to one request; history reads add none.
    assert.equal(requests, 1, 'preparation or history recovery dispatched another model request');
  } else assert.equal(end.reply, 'Creation reply complete.');
  assert(requests >= 1);
  assert(!events.some(event => event.type === 'lifecycle' && event.toolName === 'creation_draft_upsert'), text);
  if (!config) assert.equal(completed, 1 + failedPreparations);
  if (!config || config.turnIds) {
    const sessionId = events.find(event => event.type === 'session')?.sessionId;
    const remainingTurns = config?.turnIds?.slice(1) || ['fixture-turn-2', 'fixture-turn-3'];
    for (const turnId of remainingTurns) {
      const next = await fetch(base + '/chat', { method: 'POST', headers,
        body: JSON.stringify({ runtimeKey, sessionId, scope: { kind: 'creation', id: config?.conversationId || 'fixture' }, message: '1+1', turnId }),
        signal: AbortSignal.timeout(15000) });
      const lines = await next.text();
      assert.equal(next.status, 200, lines + log);
      const terminal = lines.trim().split('\n').map(JSON.parse).find(event => event.type === 'turn_end');
      assert(terminal, lines + log);
      assert.equal(terminal.error, null, JSON.stringify(terminal));
      assert.equal(terminal.reply, 'Creation reply complete.');
    }
    assert(requests >= 1 + remainingTurns.length);
    if (!config) assert.equal(completed, 3 + failedPreparations);
  }
  assert(!log.includes('技能目录读取失败'), log);
  console.log('PASS creation chat completes through the real host and official SDK');
} catch (error) {
  console.error(log); throw error;
} finally {
  if (child && child.exitCode === null && child.signalCode === null) { const exited = once(child, 'close'); child.kill('SIGKILL'); await exited; }
  for (const server of [ops, provider]) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  fs.rmSync(directory, { recursive: true, force: true });
}
