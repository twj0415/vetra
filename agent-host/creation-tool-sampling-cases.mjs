import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { createModels } from '@earendil-works/pi-ai/models';
import { createOperationBridge } from './operation-bridge.mjs';
import { createDurableSessionStore } from './durable-session-owner.mjs';
import { providerRegistration } from './canvas-turn.mjs';

const descriptors = JSON.parse(fs.readFileSync(new URL('./operation-descriptors.fixture.json', import.meta.url), 'utf8'));
const stall = 'Tool arguments stopped making progress: consecutive whitespace outside JSON strings (output_index=0, whitespace_bytes=1024, limit_bytes=1024)';

for (const scenario of ['read-only', 'forged-generation', 'stalled', 'idle', 'incomplete']) {
  test(`official text creation permission: ${scenario}`, {timeout:30000}, async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vetra-creation-sampling-'));
    const payloads = [], writes = [];
    let store;
    const server = createServer(async (req, res) => {
      if (req.url === '/ops') {
        res.setHeader('Content-Type','application/json');
        res.end(JSON.stringify({code:0,data:{ops:descriptors}})); return;
      }
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      if (req.url.startsWith('/ops/creation.draft.')) {
        writes.push(body); res.setHeader('Content-Type','application/json');
        res.end(JSON.stringify({code:0,data:{result:{id:'draft',conversationId:'conversation',revision:1}}})); return;
      }
      payloads.push(body); res.writeHead(200, {'Content-Type':'text/event-stream'});
      const frame = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({id:'fixture',object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}]}) + '\n\n');
      if (payloads.length === 1) {
        const args = {conversationId:'conversation'};
        const name = scenario === 'forged-generation' ? 'creation_draft_upsert' : 'creation_draft_get';
        frame({role:'assistant',tool_calls:[{index:0,id:'read-call',type:'function',function:{name,arguments:JSON.stringify(args)}}]});
        if (scenario === 'stalled' || scenario === 'idle') {
          res.end('data: '+JSON.stringify({error:{message:scenario==='stalled'?stall:'Model stream idle timeout: no text or tool progress for 95000 ms'}})+'\n\n'); return;
        }
        if (scenario !== 'incomplete') frame({},'tool_calls');
      } else {
        assert(body.messages.some(message=>message.role==='tool'));
        frame({role:'assistant',content:'这是一段狗的文字描写。'}); frame({},'stop');
      }
      res.end('data: [DONE]\n\n');
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(async()=>{await store?.disposeAll();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));fs.rmSync(directory,{recursive:true,force:true});});
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const bridge = createOperationBridge({opsUrl:baseUrl,hostToken:'synthetic',turnBudgetContext:new AsyncLocalStorage()});
    await bridge.loadDescriptors();
    const runtime = await ModelRuntime.create({authPath:path.join(directory,'auth.json'),modelsPath:null,refreshOnCreate:false});
    const registration = providerRegistration({api:'openai-completions',baseUrl:baseUrl+'/v1',modelId:'fixture',maxTokens:2048,contextWindow:200000});
    registration.apiKey = 'synthetic';
    registration.models[0].compat = {supportsStrictMode:true};
    runtime.registerProvider('fixture',registration);
    const models = createModels(); models.setProvider(runtime.getProvider('fixture'));
    const makeStore = () => createDurableSessionStore({sessionRoot:path.join(directory,'sessions'),workspaceRoot:path.join(directory,'workspace'),
      getModels:()=>models,getModelRef:()=>({provider:'fixture',modelId:'fixture'}),buildTools:bridge.buildTools,
      authorizeTurn:async()=>({open:true,permissionMode:'canvas'}),settings:{retry:{maxRetries:0}}});
    store = makeStore();
    const entry = await store.ensureSession('creation:sampling');
    const submission = await store.submit(entry,{turnId:'turn',requestId:'request',userText:'一只狗',content:'一只狗'});
    const record = await store.wait(entry,submission);
    assert(payloads[0].tools.some(item=>item.function?.name==='creation_draft_get'));
    assert(!payloads[0].tools.some(item=>['creation_draft_upsert','canvas_generation_propose','canvas_nodes_create'].includes(item.function?.name)));
    if (scenario === 'stalled' || scenario === 'idle' || scenario === 'incomplete') {
      assert.equal(writes.length,0); assert.equal(payloads.length,1);
      assert.equal(record.status,'unanswered'); assert.equal(record.reply,'');
      if (scenario === 'stalled') assert.equal(record.errorReason,'model_output_stalled',record.error);
      else if (scenario === 'idle') assert.equal(record.errorReason,'turn_timeout',record.error);
      else assert.match(record.error,/finish_reason/);
    } else {
      assert.equal(record.error,null,JSON.stringify(record)); assert.equal(record.reply,'这是一段狗的文字描写。');
      assert.equal(writes.length,scenario === 'forged-generation' ? 0 : 1); assert.equal(payloads.length,2);
      if (scenario === 'read-only') assert.deepEqual(writes[0].params,{conversationId:'conversation'});
    }
    const sessionId = entry.sessionId; await store.disposeAll(); store = makeStore();
    const history = await store.history('creation:sampling',sessionId);
    assert.equal(history.turns.length,1); assert.equal(history.turns[0].errorReason,record.errorReason);
    assert.equal(payloads.length,['stalled','idle','incomplete'].includes(scenario)?1:2);
  });
}
