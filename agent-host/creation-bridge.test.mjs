import { expect, test } from 'bun:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createOperationBridge } from './operation-bridge.mjs';
import { createTurnBudget } from './request-budget.mjs';
import { newTurnAccumulator } from './canvas-turn.mjs';
import { durableHistoryPage } from './durable-session-owner.mjs';

test('创作历史按持久轮次游标读取，无遗漏且拒绝未知游标', () => {
 const turns=Array.from({length:105},(_,i)=>({turnId:`turn-${i}`}));
 const latest=durableHistoryPage(turns,{});
 expect(latest.turns).toHaveLength(40);
 expect(latest.turns[0].turnId).toBe('turn-65');
 const earlier=durableHistoryPage(turns,{beforeTurnId:latest.nextBefore});
 const first=durableHistoryPage(turns,{beforeTurnId:earlier.nextBefore});
 expect([...first.turns,...earlier.turns,...latest.turns]).toEqual(turns);
 expect(first.hasMore).toBe(false);
 expect(()=>durableHistoryPage(turns,{beforeTurnId:'missing'})).toThrow('history_cursor_not_found');
});

test('文本创作工具只开放引用读取，不开放媒体写入', async () => {
 const descriptors = JSON.parse(readFileSync(new URL('./operation-descriptors.fixture.json', import.meta.url), 'utf8'));
 let seen;
 const server = createServer(async (req,res) => {
  res.setHeader('Content-Type','application/json');
  if(req.method==='GET') { res.end(JSON.stringify({code:0,data:{ops:descriptors}}));return; }
  let raw='';for await(const chunk of req)raw+=chunk;seen=JSON.parse(raw);
  res.end(JSON.stringify({code:0,data:{result:{readable:false}}}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try {
  const context=new AsyncLocalStorage();
  const bridge=createOperationBridge({opsUrl:`http://127.0.0.1:${server.address().port}`,hostToken:'test',turnBudgetContext:context});
  await bridge.loadDescriptors();
  const generation={profile:'creation',permissionMode:'canvas',active:true};
  const tools=bridge.buildTools('creation:runtime-hash',[],generation,newTurnAccumulator(0,'turn'),'session');
  expect(tools.some(tool=>tool.name==='creation_draft_upsert')).toBe(false);
  expect(tools.some(tool=>tool.name==='creation_draft_get')).toBe(true);
  expect(tools.some(tool=>tool.name==='canvas_nodes_create')).toBe(false);
  expect(tools.some(tool=>tool.name==='canvas_generation_propose')).toBe(false);
  const media=tools.find(tool=>tool.name==='media_overview');
  await context.run(createTurnBudget(),()=>media.execute('read-1',{assetId:'asset',resourceId:'resource'}));
  expect(seen.params.canvasId).toBe('');
  expect(bridge.buildTools('canvas',[],{permissionMode:'canvas',active:true},newTurnAccumulator(0,'turn'),'session').some(tool=>tool.name==='creation_draft_upsert')).toBe(false);
 } finally { await new Promise(resolve=>server.close(resolve)); }
});
