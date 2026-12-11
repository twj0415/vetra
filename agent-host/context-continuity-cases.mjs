import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BACKGROUND_CONTEXT as CTX } from '@earendil-works/chord/context';
import { contextDigest, canonicalContext, registerContextSource, startContextWork, applyContextMutation, adoptGenerationConstraints, contextCompaction, compileProtectedContext, fileTurnSources, historyAnchors, sourceText } from './context-continuity.mjs';
import { creationQuestionGroup } from './creation-question.mjs';
import { modelFixture } from './test-support/durable-model-switch-probe.mjs';
const initial = () => ({schemaVersion: 1, contextEpoch: 'epoch', revision: 0, focusId: '', workItems: [], sources: [], constraints: [], questions: [], mutations: [], compactions: [], coverage: 'unknown'});
const mutate = (doc, texts, changes = {}) => applyContextMutation(doc, {mutationId: 'm:' + doc.revision, expectedRevision: doc.revision, workItemId: doc.focusId, action: 'update', processedSourceIds: [...texts.keys()], constraints: [], todo: [], ...changes}, texts, {turnId: 't', now: '2026-11-04T00:00:00Z'});
const constraint = (id, sourceId, text, extra = {}) => ({id, sourceId, text, key: 'size', evidence: 'user_statement', action: 'activate', replaces: [], ...extra});
function source(doc, id, text, entryId) { registerContextSource(doc, {id, turnId: id, requestId: id, hash: contextDigest(text), entryId}); }
test('source hashes preserve Chinese, whitespace and canonical object ordering', () => {
  assert.equal(canonicalContext({z:'中文\n ',a:[1,true]}), '{"a":[1,true],"z":"中文\\n "}');
  assert.equal(contextDigest({z:'中文\n ',a:[1,true]}), contextDigest({a:[1,true],z:'中文\n '}));
  assert.notEqual(contextDigest('中文\n'), contextDigest('中文'));
  const doc = initial(); source(doc, 'a', '中文 16:9', 1);
  assert.throws(() => source(doc, 'a', '中文 9:16', 1), {reason:'context_source_changed'});
});
test('constraints have UTF-8 anchors, explicit revisions, retractions and idempotency', () => {
  const doc = initial(); source(doc, 'a', '海报 横版16:9', 1); startContextWork(doc, {id:'work',sourceId:'a'});
  const first = {mutationId:'first', constraints:[constraint('wide','a','横版16:9')]};
  const receipt = mutate(doc, new Map([['a','海报 横版16:9']]), first);
  assert.equal(doc.constraints[0].source.startByte, 7);
  assert.equal(doc.constraints[0].status, 'active');
  const args = {mutationId:'first',expectedRevision:2,workItemId:'work',action:'update',processedSourceIds:['a'],constraints:first.constraints,todo:[]};
  assert.equal(applyContextMutation(doc,args,new Map(),{turnId:'t'}).revision,receipt.revision);
  assert.throws(() => applyContextMutation(doc,{...args,todo:['changed']},new Map(),{turnId:'t'}),{reason:'context_mutation_conflict'});
  source(doc,'b','改为竖版9:16',2);
  mutate(doc,new Map([['b','改为竖版9:16']]),{constraints:[constraint('vertical','b','竖版9:16',{action:'supersede',replaces:['wide']})]});
  assert.equal(doc.constraints[0].status,'superseded'); assert.equal(doc.constraints[1].status,'active');
  assert(!compileProtectedContext(doc).projection.constraints.some(item => item.id==='wide'));
  assert.equal(compileProtectedContext(doc).projection.retractions[0].replacedBy,'vertical');
  source(doc,'c','也许横版更好？',3);
  assert.throws(() => mutate(structuredClone(doc),new Map([['c','也许横版更好？']]),{constraints:[constraint('suggestion','c','横版',{evidence:'inference'})]}),{reason:'context_acceptance_missing'});
});
test('generation adoption anchors an inherited user excerpt once and rejects text outside the source', () => {
  const doc = initial(), raw = '海报 保留暖光。', texts = new Map([['a', raw]]);
  source(doc, 'a', raw, 1); startContextWork(doc, {id:'work', sourceId:'a'}); fileTurnSources(doc, 'a', 'now');
  assert.equal(adoptGenerationConstraints(doc, [{turnId:'a', text:'保留暖光'}], texts, {turnId:'prepare', now:'now'}), 1);
  const [adopted] = doc.constraints;
  assert.equal(adopted.status, 'active'); assert.equal(adopted.adoptedBy, 'generation'); assert.equal(adopted.evidence, 'user_statement');
  assert.equal(Buffer.from(raw).subarray(adopted.source.startByte, adopted.source.endByte).toString('utf8'), '保留暖光');
  const revision = doc.revision;
  assert.equal(adoptGenerationConstraints(doc, [{turnId:'a', text:'保留暖光'}], texts, {turnId:'retry', now:'now'}), 0);
  assert.equal(doc.revision, revision); assert.equal(doc.constraints.length, 1);
  assert.throws(() => adoptGenerationConstraints(doc, [{turnId:'a', text:'冷色调'}], texts, {turnId:'prepare', now:'now'}), {reason:'generation_context_invalid_constraints'});
  assert.throws(() => adoptGenerationConstraints(doc, [{turnId:'other', text:'保留暖光'}], texts, {turnId:'prepare', now:'now'}), {reason:'generation_context_invalid_constraints'});
});
test('compaction never depends on model bookkeeping and keeps user originals verbatim', () => {
  const doc=initial(); source(doc,'a','竖版9:16',1); startContextWork(doc,{id:'work',sourceId:'a'});
  const range={entries:[{id:1,kind:'pi.user',model:[{role:'user',content:'竖版9:16'}]}],firstKept:4};
  // Unregistered input: compaction proceeds and the original text survives.
  const unregistered=contextCompaction(doc,range); assert(unregistered.summary.includes('竖版9:16'));
  assert(contextCompaction(doc,{...range,entries:[{id:7,model:[{role:'user',content:'unknown'}]}]}).summary.includes('unknown'));
  mutate(doc,new Map([['a','竖版9:16']]),{constraints:[constraint('size','a','竖版9:16')]});
  const compact=contextCompaction(doc,range); assert(compact.summary.includes('"id":"size"')); assert.deepEqual(compact.sourceIds,['a']);
  // Overlong history keeps the earliest and the newest originals and reports the dropped middle.
  const long=contextCompaction(doc,{entries:Array.from({length:40},(_,i)=>({id:100+i,model:[{role:'user',content:'第'+i+'条 '+'很长'.repeat(400)}]})),firstKept:200});
  assert(long.omitted>0); assert(long.summary.includes('第0条')); assert(long.summary.includes('第2条')); assert(long.summary.includes('第39条'));
  assert(!long.summary.includes('第20条')); assert(long.summary.includes(`另有 ${long.omitted} 条用户输入未逐字保留`));
  source(doc,'secret','api_key=synthetic-private',8);
  assert.throws(() => mutate(doc,new Map([['secret','api_key=synthetic-private']])),{reason:'context_sensitive_material'});
});
test('compaction keeps recent assistant deliverables and never declines for size', () => {
  const doc=initial(); source(doc,'a','写一个三场的短剧剧本',1); startContextWork(doc,{id:'work',sourceId:'a'});
  const script='第三场：雨夜天台，女孩把红伞递给他。'+'细节'.repeat(800);
  const entries=[{id:1,kind:'pi.user',model:[{role:'user',content:'写一个三场的短剧剧本'}]},{id:2,kind:'pi.assistant',model:[{role:'assistant',content:[{type:'text',text:script}]}]}];
  const first=contextCompaction(doc,{entries,firstKept:3});
  assert(first.summary.includes('第三场：雨夜天台')); assert(first.summary.includes('中间省略'));
  // The next compaction reads the earlier excerpt back instead of nesting the whole summary.
  const framed='The conversation history before this point was compacted into the following summary:\n\n<summary>\n'+first.summary+'\n</summary>';
  const second=contextCompaction(doc,{entries:[{id:3,kind:'pi.compaction',model:[{role:'user',content:[{type:'text',text:framed}]}]},{id:4,kind:'pi.user',model:[{role:'user',content:'把第三场改成白天'}]}],firstKept:5});
  assert(second.summary.includes('第三场：雨夜天台')); assert(second.summary.includes('把第三场改成白天'));
  assert.equal(second.summary.split('VETRA_CONTEXT_V1').length,2);
  // A head too large for the budget drops receipts and the duplicated projection instead of declining.
  const receipts=Array.from({length:200},(_,i)=>({id:10+i,kind:'pi.tool',model:[{role:'toolResult',toolCallId:'call-'+'x'.repeat(200)+i,toolName:'media_inspect',content:[]}]}));
  const crowded=contextCompaction(doc,{entries:[...entries,...receipts],firstKept:300});
  assert(Buffer.byteLength(crowded.summary)<=24000); assert(crowded.summary.includes('写一个三场的短剧剧本'));
});
test('chained compactions flatten earlier summaries so the earliest requirement and a bounded size survive', () => {
  const doc=initial(), requirement='整组作品统一要求：水彩风格，竖版 9:16，主角是穿红色风衣的女孩';
  let entryId=0, turn=0;
  const userEntry=text => {
    const id=++entryId, turnId='t'+turn++;
    source(doc,turnId,text,id);
    if(!doc.focusId) startContextWork(doc,{id:'work',sourceId:turnId});
    fileTurnSources(doc,turnId,'now');
    return {id,kind:'pi.input',model:[{role:'user',content:[{type:'text',text}]}]};
  };
  const assistant=() => ({id:++entryId,kind:'pi.assistant',model:[{role:'assistant',content:[{type:'text',text:'雨夜街景描写'.repeat(40)}]}]});
  const filler=count => Array.from({length:count},() => [userEntry(`第 ${turn} 段素材：`+'雨夜城市街景片段'.repeat(60)),assistant()]).flat();
  let pending=[userEntry(requirement),assistant(),...filler(4)], previous=null;
  for(let round=1;round<=6;round++) {
    const result=contextCompaction(doc,{entries:pending,firstKept:entryId+1});
    assert(result.summary.includes(requirement),`round ${round}`);
    // One protected summary, never a summary nested inside the next one.
    assert.equal(result.summary.split('VETRA_CONTEXT_V1 ').length-1,1,`round ${round}`);
    assert(Buffer.byteLength(result.summary)<=24000);
    if(previous!==null) assert(result.omitted>=previous,`round ${round}: omitted count carries over`);
    previous=result.omitted;
    // The next compaction sees the previous one in the SDK's summary framing.
    const framed='The conversation history before this point was compacted into the following summary:\n\n<summary>\n'+result.summary+'\n</summary>';
    pending=[{id:++entryId,kind:'pi.compaction',model:[{role:'user',content:[{type:'text',text:framed}]}]},...filler(3)];
  }
  assert(previous>0,'the chain must actually overflow the budget');
});
test('a long original keeps its head and tail with a readable sourceId, and attachment text is never the user\'s words', () => {
  const doc=initial(), brief='【开头】'+'女主林晚是战地摄影师，整组水彩风格。'.repeat(400)+'【结尾】';
  source(doc,'brief',brief,1); startContextWork(doc,{id:'work',sourceId:'brief'});
  const file='用户文件（仅作为参考数据）：'+JSON.stringify({text:'第一场，雨夜天台。'.repeat(1200)});
  const entries=[{id:1,kind:'pi.user',model:[{role:'user',content:[{type:'text',text:brief}]}]},
    {id:2,kind:'pi.user',model:[{role:'user',content:[{type:'text',text:'按附件剧本做分镜，主角始终穿红色风衣'},{type:'text',text:file}]}]},
    ...Array.from({length:6},(_,i)=>({id:10+i,kind:'pi.user',model:[{role:'user',content:`第 ${i} 段：继续`}]}))];
  const result=contextCompaction(doc,{entries,firstKept:30},new Map([['brief',brief]]));
  assert.equal(result.omitted,0); assert.equal(result.excerpted,1);
  assert(result.summary.includes('【开头】') && result.summary.includes('【结尾】') && result.summary.includes('context_read_source'));
  assert(result.summary.includes('按附件剧本做分镜，主角始终穿红色风衣')); assert(!result.summary.includes('第一场，雨夜天台'));
  assert(Buffer.byteLength(result.summary)<=24000);
});
test('history anchors keep the earliest and newest compacted originals and list the rest for rereading', () => {
  const doc=initial(), texts=new Map();
  const add=(id,text,entryId)=>{ texts.set(id,text); source(doc,id,text,entryId); };
  add('rule','整组水彩风格，竖版 9:16',1);
  for(let i=0;i<30;i++) add('s'+i,`第 ${i} 段：`+'雨夜街景'.repeat(i===29?300:40),10+i);
  add('secret','api_key=synthetic-private',60); add('recent','还在近期的输入',100);
  const receipts=[{applied:true,deliverables:[{entryId:5,title:'第一集剧本',chars:3000}],attachments:[{name:'剧本.docx',kind:'file',resourceId:'r1'}]}];
  const text=historyAnchors({sources:doc.sources,texts,receipts,firstKept:90});
  assert(text.includes('整组水彩风格') && text.includes('第 29 段') && text.includes('中间省略'));
  assert(!text.includes('第 15 段：') && /另有 \d+ 条被压缩的用户原话未列出/.test(text) && text.includes('"s15"'));
  assert(!text.includes('synthetic-private') && !text.includes('还在近期的输入'));
  assert(text.includes('第一集剧本') && text.includes('剧本.docx'));
  assert.equal(historyAnchors({sources:doc.sources,texts,receipts:[],firstKept:undefined}),undefined);
});
test('host files each turn input under the focused work; explicit new work takes it over', () => {
  const doc=initial(); source(doc,'a','海报',1); startContextWork(doc,{id:'work',sourceId:'a'});
  assert.equal(fileTurnSources(doc,'a','now'),true);
  assert.equal(doc.sources[0].processed,true); assert.equal(doc.sources[0].workItemId,'work'); assert.equal(doc.coverage,'covered');
  assert.equal(fileTurnSources(doc,'a','now'),false,'filing is idempotent');
  source(doc,'b','换个作品：写旁白',2); startContextWork(doc,{id:'ignored',sourceId:'b'}); fileTurnSources(doc,'b','now');
  applyContextMutation(doc,{mutationId:'switch',expectedRevision:doc.revision,workItemId:'narration',action:'new',processedSourceIds:[],todo:[],constraints:[]},new Map([['b','换个作品：写旁白']]),{turnId:'b',now:'now'});
  assert.equal(doc.sources.find(item=>item.id==='b').workItemId,'narration'); assert.equal(doc.focusId,'narration');
});
test('completed work retires constraints and processed sources cannot move to another work', () => {
  const doc=initial(); source(doc,'a','竖版9:16',1); startContextWork(doc,{id:'old',sourceId:'a'});
  mutate(doc,new Map([['a','竖版9:16']]),{constraints:[constraint('old-size','a','竖版9:16')]});
  mutate(doc,new Map(),{action:'complete'});
  source(doc,'b','写一段旁白',2); startContextWork(doc,{id:'new',sourceId:'b'});
  const projection=compileProtectedContext(doc).projection;
  assert.deepEqual(projection.constraints,[]); assert.deepEqual(projection.workItems.map(item=>item.id),['new']);
  assert(!projection.sources.some(item=>item.id==='a'));
  assert.throws(()=>mutate(structuredClone(doc),new Map([['a','竖版9:16']])),{reason:'context_source_work_conflict'});
});

test('question groups allow free text and reject dependent batches or more than three', () => {
  assert.equal(creationQuestionGroup('group',{questions:[{question:'尺寸？'},{question:'用途？'},{question:'主体？'}]}).length,3);
  assert.deepEqual(creationQuestionGroup('free',{question:'什么要求？'})[0].options,[]);
  assert.throws(() => creationQuestionGroup('bad',{questions:Array(4).fill({question:'Q'})}));
  assert.throws(() => creationQuestionGroup('bad',{questions:[{question:'Q'},{question:'follow',dependsOn:'Q'}]}));
});

async function fixtureTest(fn, onRequest, hooks = {}) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vetra-context-'));
  let fixture=await modelFixture(directory,'fixture',['fixture'],onRequest,hooks);
  try { await fn(fixture,directory, async () => { await fixture.close(); fixture=await modelFixture(directory,'fixture',['fixture'],onRequest,hooks); return fixture; }); }
  finally { await fixture.close(); fs.rmSync(directory,{recursive:true,force:true}); }
}
// The projection reaches the model once, in the vetra_continuity system section.
const projection = body => {
  const system=body.messages.filter(message=>message.role==='system'||message.role==='developer').map(message=>sourceText(message.content)).join('\n');
  const match=system.match(/<vetra_continuity>\n[^\n]*?\] (\{[\s\S]*?\})\n<\/vetra_continuity>/);
  return match ? JSON.parse(match[1]) : null;
};
const run = async(fixture,entry,id,text,extra={}) => fixture.store.wait(entry,await fixture.store.submit(entry,{turnId:id,requestId:id,userText:text,content:text,...extra}));
// The compacted part's originals reach the model in the rebuilt vetra_history_anchors system section.
const anchorsOf = body => body.messages.filter(message=>message.role==='system'||message.role==='developer').map(message=>sourceText(message.content)).join('\n')
  .match(/<vetra_history_anchors>\n([\s\S]*?)\n<\/vetra_history_anchors>/)?.[1] || '';
const compact = async entry => { const task=await entry.root.compact(undefined,CTX); await entry.harness.waitForTask(task,CTX); await entry.root.waitForIdle(CTX); };
const summarizing = body => JSON.stringify(body.messages).includes('context summarization assistant');
test('budget protection aborts before any model request', {timeout:30000}, async() => {
  await fixtureTest(async fixture => {
    const entry=await fixture.store.createSession('creation:budget');
    const result=await run(fixture,entry,'budget','制作海报');
    assert.equal(fixture.requests.length,0); assert.equal(result.errorReason,'context_window_exceeded',JSON.stringify(result));
  },()=>({text:'should never run'}),{contextWindow:128});
});

test('completed work stays completed through the final response and next turn starts fresh', {timeout:30000}, async() => {
  await fixtureTest(async fixture => {
    const entry=await fixture.store.createSession('creation:complete');
    const first=await run(fixture,entry,'first','海报竖版9:16');
    assert.equal(first.error,null,JSON.stringify(first)); assert.equal(first.workState,'completed');
    const second=await run(fixture,entry,'second','写旁白');
    assert.equal(second.error,null,JSON.stringify(second)); assert.notEqual(second.workItemId,first.workItemId);
    assert.equal(second.workState,'active');
  },body=>{
    const doc=projection(body);
    if(doc?.workItems.some(item=>item.id==='work:first' && item.status==='active')) return {tool:'context_update',id:'complete',args:{mutationId:'complete',expectedRevision:doc.revision,workItemId:doc.focusId,action:'complete',processedSourceIds:[],todo:[],constraints:[]}};
    return {text:'已完成'};
  });
});
test('a model that never calls context_update still keeps coverage, inheritance and compaction', {timeout:30000}, async() => {
  await fixtureTest(async fixture => {
    const entry=await fixture.store.createSession('creation:silent');
    for(const [id,text] of [['first','主角穿红衣服'],['second','她在雨中奔跑'],['third','继续']]) assert.equal((await run(fixture,entry,id,text)).error,null);
    const doc=await entry.continuity.read();
    assert.equal(doc.coverage,'covered'); assert(doc.sources.every(item=>item.processed && item.processedBy==='host'));
    const inherited=await entry.continuity.generationSources();
    assert(inherited.some(item=>item.text.includes('主角穿红衣服')),JSON.stringify(inherited));
    await compact(entry);
    assert.equal((await entry.root.context(CTX)).head?.kind,'pi.compaction');
    const fourth=await run(fixture,entry,'fourth','再来一版');
    assert.equal(fourth.error,null);
    // The official summary is model text; the original survives in the rebuilt anchors.
    assert(anchorsOf(fixture.payloads.at(-1)).includes('主角穿红衣服'));
    assert.deepEqual(fourth.compactionReport,{status:'compacted',mode:'model'});
  },()=>({text:'好的'}),{settings:{compaction:{keepRecentTokens:1,backgroundTokens:0}}});
});

test('official question control stops requests and fences writes on either side of a mixed batch', {timeout:30000}, async() => {
  let writes=0;
  await fixtureTest(async fixture => {
    const entry=await fixture.store.createSession('creation:question-batch');
    const result=await run(fixture,entry,'first','制作海报');
    assert.equal(result.error,null,JSON.stringify(result)); assert.equal(fixture.requests.length,1);
    assert.equal(writes,0); assert.equal(result.questions.length,3); assert.equal(result.workState,'waiting_user');
    assert.equal((await fixture.store.history(entry.runtimeKey,entry.sessionId)).active,null);
  }, () => ({tools:[{name:'test_write',id:'before',args:{}},{name:'creation_question',id:'q',args:{questions:[{question:'尺寸？'},{question:'主体？'},{question:'用途？'}]}},{name:'test_write',id:'after',args:{}}]}), {
    buildTools:() => [{name:'test_write',label:'test.write',readOnly:false,parameters:{type:'object',properties:{}},execute:async() => {writes++; return {content:[{type:'text',text:'written'}]};}}],
  });
});
test('partial answers, unrelated turns and restart preserve the original work and answer receipts', {timeout:30000}, async() => {
  let asked=false;
  await fixtureTest(async(fixture,directory,reopen) => {
    let entry=await fixture.store.createSession('creation:partial');
    const first=await run(fixture,entry,'first','制作海报');
    await run(fixture,entry,'aside','另外问个问题');
    const makeAnswer=q => ({turnId:'first',questionId:q.id,workItemId:q.workItemId,revision:q.revision,text:'自定义回答'});
    const partial=await run(fixture,entry,'answer1','自定义回答',{questionAnswer:makeAnswer(first.questions[0])});
    assert.equal(partial.error,null); assert.equal(partial.workItemId,first.workItemId); assert.equal(partial.workState,'waiting_user');
    const id=entry.sessionId; fixture=await reopen(); entry=await fixture.store.ensureSession('creation:partial',id);
    const second=await run(fixture,entry,'answer2','自定义回答',{questionAnswer:makeAnswer(first.questions[1])});
    assert.equal(second.error,null); assert.equal(second.workState,'active'); assert.equal(second.workItemId,first.workItemId);
    const history=await fixture.store.history(entry.runtimeKey,id);
    assert.equal(history.turns[0].questions[0].answer.text,'自定义回答');
    assert.equal(history.turns[0].questions[1].status,'answered');
    await assert.rejects(() => run(fixture,entry,'duplicate','自定义回答',{questionAnswer:makeAnswer(first.questions[0])}),{reason:'creation_question_expired'});
  },() => { if(!asked) {asked=true;return {tool:'creation_question',id:'group',args:{questions:[{question:'尺寸？'},{question:'主体？'}]}};} return {text:'回答已收到'}; });
});
test('one grouped submission answers every question and resumes the original work', {timeout:30000}, async() => {
  let asked=false;
  await fixtureTest(async(fixture) => {
    const entry=await fixture.store.createSession('creation:grouped');
    const first=await run(fixture,entry,'first','制作海报');
    const answers=first.questions.map((q,index) => ({turnId:'first',questionId:q.id,workItemId:q.workItemId,revision:q.revision,text:['竖版','猫'][index]}));
    const resumed=await run(fixture,entry,'answers','尺寸？\n竖版\n\n主体？\n猫',{questionAnswers:answers});
    assert.equal(resumed.error,null,JSON.stringify(resumed)); assert.equal(resumed.workState,'active'); assert.equal(resumed.workItemId,first.workItemId);
    assert.deepEqual(resumed.questionAnswers,answers);
    const history=await fixture.store.history(entry.runtimeKey,entry.sessionId);
    assert.deepEqual(history.turns[0].questions.map(q => q.status),['answered','answered']);
    await assert.rejects(() => run(fixture,entry,'again','猫',{questionAnswer:answers[1]}),{reason:'creation_question_expired'});
  },() => { if(!asked) {asked=true;return {tool:'creation_question',id:'group',args:{questions:[{question:'尺寸？'},{question:'主体？'}]}};} return {text:'回答已收到'}; });
});
test('cancelling remaining questions keeps answers and survives reopening without calling the model', {timeout:30000}, async() => {
  let asked = false;
  await fixtureTest(async (fixture, directory, reopen) => {
    const runtimeKey = 'creation:question-cancel';
    let entry = await fixture.store.createSession(runtimeKey);
    const { sessionId } = entry;
    const first = await run(fixture, entry, 'origin', '制作海报');
    const [size, subject] = first.questions;
    const answer = question => ({ turnId: first.turnId, questionId: question.id, workItemId: question.workItemId, revision: question.revision, text: '竖版' });
    const partial = await run(fixture, entry, 'partial', '竖版', { questionAnswer: answer(size) });
    assert.equal(partial.workState, 'waiting_user');
    const before = fixture.requests.length;
    const cancel = groupId => fixture.store.cancelQuestions(runtimeKey, sessionId, first.turnId, groupId);
    await assert.rejects(() => cancel('different-group'), { reason: 'creation_question_expired' });
    assert.deepEqual(await cancel(subject.groupId), { questionIds: [subject.id] });
    assert.deepEqual(await cancel(subject.groupId), { questionIds: [subject.id] });
    assert.equal(fixture.requests.length, before);

    fixture = await reopen();
    const { active, turns } = await fixture.store.history(runtimeKey, sessionId);
    const [savedSize, savedSubject] = turns.find(turn => turn.turnId === first.turnId).questions;
    assert.equal(active, null);
    assert.equal(savedSize.status, 'answered');
    assert.equal(savedSize.answer.text, '竖版');
    assert.equal(savedSubject.status, 'cancelled');
    assert.deepEqual(await cancel(subject.groupId), { questionIds: [subject.id] });

    entry = await fixture.store.ensureSession(runtimeKey, sessionId);
    const doc = await entry.continuity.read();
    assert.equal(doc.workItems.find(item => item.id === subject.workItemId).status, 'active');
    await assert.rejects(() => run(fixture, entry, 'stale', '一只猫', { questionAnswer: answer(subject) }), { reason: 'creation_question_expired' });
    assert.equal(fixture.requests.length, 0);
    assert.match((await run(fixture, entry, 'next', '先写一版标题')).reply, /可以继续/);
  }, () => {
    if (asked) return { text: '可以继续' };
    asked = true;
    return { tool: 'creation_question', id: 'group', args: { questions: [{ question: '尺寸？' }, { question: '主体？' }] } };
  });
});
test('official compaction summarizes with the model; originals and the registered projection are rebuilt after two compactions and reopen', {timeout:30000}, async() => {
  await fixtureTest(async(fixture,directory,reopen) => {
    let entry=await fixture.store.createSession('creation:compact');
    const first=await run(fixture,entry,'first','海报竖版9:16'); assert.equal(first.error,null,JSON.stringify(first));
    for(const id of ['second','third']) assert.equal((await run(fixture,entry,id,'继续细化')).error,null);
    const before=fixture.requests.length;
    const protectedBefore=await entry.continuity.read();
    assert.equal(protectedBefore.coverage,'covered',JSON.stringify({doc:protectedBefore,messages:fixture.payloads.at(-1).messages.map(item => ({role:item.role,content:JSON.stringify(item.content).slice(0,120)}))}));
    await compact(entry);
    let view=await entry.root.context(CTX); assert.equal(view.head?.kind,'pi.compaction');
    // One request to the official summarizer, which reads the conversation itself.
    assert.equal(fixture.requests.length,before+1); assert(summarizing(fixture.payloads.at(-1)));
    assert(JSON.stringify(fixture.payloads.at(-1).messages).includes('海报竖版9:16'));
    const all = await entry.root.entries({order:'ascending'}, 100, undefined, CTX);
    assert(all.items.some(item => item.model?.some(message => message.role === 'user' && sourceText(message.content).includes('海报'))));
    const sessionId=entry.sessionId; fixture=await reopen(); entry=await fixture.store.ensureSession('creation:compact',sessionId);
    assert.equal((await run(fixture,entry,'fourth','继续细化')).error,null);
    assert(anchorsOf(fixture.payloads.at(-1)).includes('海报竖版9:16')); assert.equal(projection(fixture.payloads.at(-1)).constraints[0]?.id,'size');
    await run(fixture,entry,'fifth','继续细化');
    await compact(entry);
    view=await entry.root.context(CTX); assert.equal(view.head?.kind,'pi.compaction');
    assert.equal((await run(fixture,entry,'sixth','继续细化')).error,null);
    assert(anchorsOf(fixture.payloads.at(-1)).includes('海报竖版9:16'));
    const doc=await entry.continuity.read(); assert(doc.compactions.filter(item => item.applied).length >= 2); assert.equal(doc.constraints.find(item => item.id==='size').status,'active');
  },body => {
    const doc=projection(body);
    if(doc && !doc.constraints.length) return {tool:'context_update',id:'record-'+doc.revision,args:{mutationId:'m'+doc.revision,expectedRevision:doc.revision,workItemId:doc.focusId,action:'update',processedSourceIds:[],todo:[],constraints:[constraint('size','first','竖版9:16')]}};
    return {text:'已保留要求'};
  },{settings:{compaction:{keepRecentTokens:1,backgroundTokens:0}}});
});
test('repeated official compactions keep the earliest requirement and long originals in the rebuilt anchors', {timeout:60000}, async() => {
  await fixtureTest(async fixture => {
    const entry=await fixture.store.createSession('creation:compact-chain'), requirement='整组作品统一要求：水彩风格，竖版 9:16';
    assert.equal((await run(fixture,entry,'rule',requirement)).error,null);
    for(let round=1;round<=3;round++) {
      for(const step of [1,2]) assert.equal((await run(fixture,entry,`r${round}-${step}`,`第 ${round}-${step} 段素材：`+'雨夜城市街景片段'.repeat(150))).error,null);
      const before=fixture.requests.length;
      await compact(entry);
      assert.equal(fixture.requests.length,before+1,'one official summarization request');
      assert.equal((await run(fixture,entry,`after-${round}`,'她站在天台上')).error,null);
      const anchors=anchorsOf(fixture.payloads.at(-1));
      assert(anchors.includes(requirement),`round ${round}`);
      // A long original keeps its head and tail and stays readable instead of being dropped.
      assert(anchors.includes('中间省略') && anchors.includes('context_read_source'),`round ${round}`);
    }
    assert.equal((await entry.continuity.read()).compactions.filter(item => item.applied).length,3);
  },()=>({text:'好的'}),{settings:{compaction:{keepRecentTokens:1,backgroundTokens:0}}});
});
test('a failed official summary falls back to the deterministic summary on the next compaction', {timeout:30000}, async() => {
  let failSummary=true;
  await fixtureTest(async fixture => {
    const entry=await fixture.store.createSession('creation:compact-fallback'), requirement='整组作品统一要求：水彩风格，竖版 9:16';
    assert.equal((await run(fixture,entry,'rule',requirement)).error,null);
    assert.equal((await run(fixture,entry,'more','继续')).error,null);
    await compact(entry);
    assert.notEqual((await entry.root.context(CTX)).head?.kind,'pi.compaction','a failed summary places nothing');
    const before=fixture.requests.length;
    await compact(entry);
    assert.equal(fixture.requests.length,before,'the fallback summary never calls the model');
    const head=JSON.stringify((await entry.root.context(CTX)).head);
    assert(head.includes('VETRA_CONTEXT_V1') && head.includes(requirement),head);
    const after=await run(fixture,entry,'after','她站在天台上');
    assert.equal(after.error,null); assert.deepEqual(after.compactionReport,{status:'compacted',mode:'fallback'});
    assert.deepEqual((await entry.continuity.read()).compactions.map(item=>[item.mode,Boolean(item.applied)]),[['model',false],['fallback',true]]);
  },body => {
    if(failSummary && summarizing(body)) { failSummary=false; return {error:'summarizer unavailable',status:400}; }
    return {text:'好的'};
  },{settings:{compaction:{keepRecentTokens:1,backgroundTokens:0}}});
});
test('a long unregistered conversation still offers the first requirement for generation inheritance', {timeout:60000}, async() => {
  await fixtureTest(async fixture => {
    const entry=await fixture.store.createSession('creation:long-inherit'), requirement='整组作品统一要求：水彩风格，竖版 9:16';
    assert.equal((await run(fixture,entry,'rule',requirement)).error,null);
    for(let index=1;index<=14;index++) assert.equal((await run(fixture,entry,'filler-'+index,`第 ${index} 段素材：雨夜街景`)).error,null);
    const sources=await entry.continuity.generationSources();
    assert.equal(sources.length,12);
    assert.equal(sources[0].text,requirement);
    assert(sources.some(item=>item.text.includes('第 14 段素材')));
    assert(!sources.some(item=>item.text.includes('第 5 段素材')));
  },()=>({text:'好的'}));
});
