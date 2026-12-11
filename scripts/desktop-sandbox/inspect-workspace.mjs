import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

if (process.env.USERNAME !== 'WDAGUtilityAccount') throw new Error('Sandbox only');
const deadline = Date.now() + 90000;
let target;
while (!target && Date.now() < deadline) {
  try {
    const response = await fetch('http://127.0.0.1:48444/json/list', { signal: AbortSignal.timeout(5000) });
    if (response.ok) target = (await response.json()).find(({ url }) => url.startsWith('http://tauri.localhost/'));
  } catch { /* The WebView process may still be starting. */ }
  if (!target) await new Promise(resolve => setTimeout(resolve, 300));
}
if (!target) throw new Error('Installed application document not found');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
let sequence = 0;
const pending = new Map();
socket.addEventListener('message', ({ data }) => {
  const message = JSON.parse(data);
  const call = pending.get(message.id);
  if (!call) return;
  pending.delete(message.id);
  clearTimeout(call.timer);
  if (message.error) call.reject(new Error(JSON.stringify(message.error)));
  else call.resolve(message.result);
});
function rpc(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP request timed out')); }, 15000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
try {
  let observation;
  do {
    const result = await rpc('Runtime.evaluate', {
      expression: `(async () => ({url: location.href, readyState: document.readyState,
        text: document.body.innerText.slice(0, 12000), buttons: [...document.querySelectorAll('button')].map(b => ({text:b.innerText,label:b.getAttribute('aria-label')})),
        titleBar: !!document.querySelector('.desktop-title-bar'),
        host: await window.__TAURI__?.core.invoke('runtime_status')}))()`,
      awaitPromise: true, returnByValue: true,
    });
    if (!result.exceptionDetails) observation = result.result.value;
    if (!process.argv.includes('--wait-ready') || (observation?.titleBar && observation.readyState === 'complete')) break;
    await new Promise(resolve => setTimeout(resolve, 300));
  } while (Date.now() < deadline);
  if (!observation || (process.argv.includes('--wait-ready') && !observation.titleBar)) {
    throw new Error('Installed React workspace did not render its desktop title bar');
  }
  const path = join('C:/VetraAcceptance/results', `workspace-observation-${Date.now()}.json`);
  await writeFile(path, JSON.stringify(observation, null, 2));
  console.log(path);
} finally {
  socket.close();
}
