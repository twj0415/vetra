import { isPreparationNudge } from './conversation-context.mjs';
// Historical native grants derive from official committed tool results and the
// host journal's exact submission identity, never provider/user text.
export const nativeSourceKey = source => JSON.stringify(Object.fromEntries(Object.entries(source).filter(([key])=>key!=='originTurnId' && key!=='toolCallId').sort(([a],[b])=>a.localeCompare(b))));
export async function officialNativeHistory(entry, doc, context) {
  const view=await entry.root.context(context);
  const rounds=[];
  await entry.harness.commit(async tx=>{
    for(const turn of [...(doc.turns || []),...(doc.active ? [doc.active] : [])]) {
      if(!turn.turnId || !turn.requestId || (!turn.submissionId && turn!==doc.active)) continue;
      const submission=await (turn.submissionId ? tx.submission(turn.submissionId) : tx.submissionByRequest(entry.root.id,turn.requestId));
      if(!submission || submission.conversationId!==entry.root.id || submission.requestId!==turn.requestId || submission.entry===undefined) continue;
      if(turn!==doc.active && submission.status!=='done') continue;
      rounds.push({turnId:turn.turnId,entryId:submission.entry,historical:turn!==doc.active,preparation:turn.generationPreparation ? turn : null});
    }
  },context);
  rounds.sort((a,b)=>a.entryId-b.entryId);
  const origins=new Map();
  const preparations=new Map();
  // Preserve contribution indexes while walking each committed entry only once.
  const entries=view.entries.map((item,index)=>({item,index})).sort((a,b)=>a.item.id-b.item.id);
  let roundIndex=-1;
  for(const {item,index} of entries){
    while(roundIndex+1<rounds.length && rounds[roundIndex+1].entryId<=item.id) roundIndex++;
    const round=rounds[roundIndex];
    if(!round || item.id===round.entryId) continue;
    if(round.historical && round.preparation) {
      for(const message of view.contributions[index] || []) {
        if(message.role==='assistant' || message.role==='toolResult' || isPreparationNudge(message)) preparations.set(JSON.stringify(message),round.preparation);
      }
    }
    for(const message of item.model || []){
      if(message.role!=='toolResult'||!/^media_(overview|inspect|check)$/.test(message.toolName||''))continue;
      for(const content of message.content||[])for(const line of String(content.text||'').split('\n')){
        const prefix=['VETRA_MEDIA_REF_V1:','VETRA_MEDIA_PART_V1:'].find(prefix=>line.startsWith(prefix));if(!prefix)continue;
        const part=JSON.parse(line.slice(prefix.length));
        if(!part.source || (part.source.originTurnId && part.source.originTurnId!==round.turnId))throw Error('native_history_origin_conflict');
        const key=`${message.toolCallId}:${nativeSourceKey(part.source)}`;
        const prior=origins.get(key);if(prior && prior.originTurnId!==round.turnId)throw Error('native_history_origin_ambiguous');
        origins.set(key,{originTurnId:round.turnId,historical:round.historical});
      }
    }
  }
  return {origins,rounds,preparations};
}
