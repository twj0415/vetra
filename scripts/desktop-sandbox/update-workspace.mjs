import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';

assert.equal(process.env.USERNAME, 'WDAGUtilityAccount', 'Sandbox only');
const baseVersion = process.argv.find(value => value.startsWith('--base-version='))?.slice('--base-version='.length);
const stableVersion = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
assert.ok(baseVersion?.startsWith('v') && stableVersion.test(baseVersion.slice(1)), 'Pass --base-version=vMAJOR.MINOR.PATCH');
const input = 'C:/VetraAcceptance/input/update';
const results = 'C:/VetraAcceptance/results';
const install = join(process.env.LOCALAPPDATA, 'Programs/vetra');
const configRoot = join(process.env.APPDATA, 'vetra');
let workspace = configRoot;
try {
  const location = JSON.parse(await readFile(join(configRoot, 'storage-location.json'), 'utf8'));
  assert.equal(typeof location.dataDir, 'string');
  workspace = location.dataDir;
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const updates = join(process.env.LOCALAPPDATA, 'app.vetra.desktop/updates');
const feedBytes = await readFile(join(input, 'desktop-update-tauri.acceptance.json'));
const feed = JSON.parse(feedBytes);
assert.ok(typeof feed.version === 'string' && stableVersion.test(feed.version), 'Expected a stable candidate version in the feed');
const baseParts = baseVersion.slice(1).split('.').map(BigInt);
const candidateParts = feed.version.split('.').map(BigInt);
const firstChangedPart = candidateParts.findIndex((part, index) => part !== baseParts[index]);
assert.ok(firstChangedPart >= 0 && candidateParts[firstChangedPart] > baseParts[firstChangedPart], 'Candidate must be newer than the base installer');
const artifact = feed.platforms['windows-x86_64'];
const runId = randomUUID();
const startedAt = new Date().toISOString();
const counts = { checks: 0, downloads: 0 };
const nativeReview = process.argv.includes('--native-review');
const reuseBase = process.argv.includes('--reuse-installed-base');
const server = createServer({ cert: await readFile(join(input, 'localhost.cert.pem')), key: await readFile(join(input, 'localhost.key.pem')) }, (request, response) => {
  if (request.method === 'GET' && request.url === '/tauri-acceptance/desktop-update-tauri.acceptance.json') {
    counts.checks++;
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    response.end(feedBytes);
  } else if (request.method === 'GET' && request.url === new URL(artifact.url).pathname) {
    counts.downloads++;
    response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': artifact.size });
    createReadStream(join(input, 'candidate-setup.exe')).on('error', () => response.destroy()).pipe(response);
  } else { response.writeHead(404).end(); }
});
let socket;
let sequence = 0;
const pending = new Map();
function rpc(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout')); }, 15000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await rpc('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function waitFor(check, timeout, label) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await delay(300);
  }
  throw new Error(label);
}
function scope() {
  const db = new DatabaseSync(join(workspace, 'vetra.db'), { readOnly: true });
  try { return db.prepare('SELECT id FROM workspaces LIMIT 1').get()?.id; } finally { db.close(); }
}
try {
  await writeFile(join(results, 'update-result.json'), JSON.stringify({ state: 'running', runId, startedAt }, null, 2));
  await writeFile(join(results, 'update-awaiting-click.json'), JSON.stringify({ state: 'preparing', runId, startedAt }));
  const candidatePath = join(input, 'candidate-setup.exe');
  assert.equal((await stat(candidatePath)).size, artifact.size, 'Candidate installer size differs from signed feed');
  const candidateDigest = createHash('sha256');
  for await (const chunk of createReadStream(candidatePath)) candidateDigest.update(chunk);
  assert.equal(candidateDigest.digest('hex'), artifact.sha256, 'Candidate installer digest differs from signed feed');
  let previousPreparationId;
  try {
    previousPreparationId = JSON.parse(await readFile(join(updates, 'confirmed-install.json'), 'utf8')).preparationId;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await new Promise((resolve, reject) => server.listen(48443, '127.0.0.1', resolve).once('error', reject));
  if (!reuseBase) {
    const installed = spawnSync(join(input, 'base-setup.exe'), ['/S'], { timeout: 300000, encoding: 'utf8' });
    assert.ifError(installed.error);
    assert.equal(installed.status, 0, 'Base installation failed');
  }
  const baseManifest = JSON.parse(await readFile(join(install, 'vetra-components.json'), 'utf8'));
  assert.equal(baseManifest.version, baseVersion);
  const launchEnvironment = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-address=127.0.0.1 --remote-debugging-port=48444' };
  const child = nativeReview
    ? spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(input, 'launch-product.ps1')], { env: launchEnvironment, windowsHide: true, stdio: 'ignore' })
    : spawn(join(install, 'Vetra.exe'), [], { cwd: install, env: launchEnvironment, stdio: 'ignore' });
  if (!nativeReview) {
  const target = await waitFor(async () => {
    assert.equal(child.exitCode, null, 'Base application exited early');
    try {
      const response = await fetch('http://127.0.0.1:48444/json/list', { signal: AbortSignal.timeout(1000) });
      return (await response.json()).find(({ url }) => url.startsWith('http://tauri.localhost/'));
    } catch { return null; }
  }, 90000, 'Base WebView unavailable');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    const call = pending.get(message.id);
    if (!call) return;
    pending.delete(message.id); clearTimeout(call.timer);
    if (message.error) call.reject(new Error(JSON.stringify(message.error))); else call.resolve(message.result);
  });
  await waitFor(() => evaluate("!!document.querySelector('.desktop-title-bar') && !!document.querySelector('[data-desktop-update-status=available]')"), 90000, 'Signed update not offered');
  const status = await evaluate("window.__TAURI__.core.invoke('desktop_update', {action:'status'})");
  assert.equal(status.currentVersion, baseVersion);
  assert.equal(status.latestVersion, `v${feed.version}`);
  } else {
    await waitFor(() => counts.checks > 0, 90000, 'Base app did not fetch the trusted HTTPS feed');
  }
  const before = scope();
  assert.ok(before);
  const marker = `sandbox-exact-candidate-update:${runId}`;
  await writeFile(join(workspace, 'p8-update-marker.txt'), marker);
  if (nativeReview) await writeFile(join(results, 'update-awaiting-click.json'), JSON.stringify({state: 'awaiting_click', runId, startedAt, from: baseManifest.version, to: feed.version, httpsFeedRequested: true}));
  if (!nativeReview) assert.equal(await evaluate("(() => { const b = document.querySelector('button.app-workspace-update-action'); if (!b) return false; b.click(); return true; })()"), true);
  const receipt = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(join(updates, 'confirmed-install.json'), 'utf8'));
      return typeof value.preparationId === 'string' && value.preparationId !== previousPreparationId ? value : null;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return null;
    }
  }, 300000, 'Updated application did not confirm startup');
  assert.equal(receipt.targetVersion, feed.version);
  assert.equal(receipt.artifactDigest, artifact.sha256);
  assert.equal(scope(), before, 'Update changed workspace identity');
  assert.equal(await readFile(join(workspace, 'p8-update-marker.txt'), 'utf8'), marker);
  const manifest = JSON.parse(await readFile(join(install, 'vetra-components.json'), 'utf8'));
  assert.equal(manifest.version, `v${feed.version}`);
  assert.ok(counts.checks > 0 && counts.downloads > 0);
  const result = { state: 'passed', runId, startedAt, preparationId: receipt.preparationId, from: baseVersion, to: manifest.version, installerSha256: artifact.sha256, startupConfirmed: true, workspacePreserved: true, https: counts };
  await writeFile(join(results, 'update-result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} catch (error) {
  await writeFile(join(results, 'update-result.json'), JSON.stringify({
    state: 'failed', runId, startedAt, error: error.message, observedAt: new Date().toISOString(), https: counts,
  }, null, 2));
  throw error;
} finally {
  socket?.close();
  server.closeAllConnections();
  server.close();
}
