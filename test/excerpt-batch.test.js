import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatGeneration,normalOptions } from '../src/application/chat-generation.ts';
import { Generate } from '../src/application/generate.ts';
import { Rooms } from '../src/application/rooms.ts';
import { Chat } from '../src/application/chat.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { decodeBackup,exportBackup } from '../src/core/domain/backup.ts';
import { messageCost } from '../src/llm/context-budget.ts';
import { meta } from './domain-fixture.js';
import { turns,facts } from './inn-fixture.js';
const swap=s=>s.replaceAll('朔','藍').replaceAll('紬','凪').replaceAll('玄','海斗');
const secret='銀の羅針盤';
async function play(excerpt,n=120,t) {
  const disk=new MemoryStorage(); const saves=new Saves(disk); await saves.open(); await new Rooms(saves).harbor('port');
  const room=saves.roomRecord('port'); const chat=new Chat(saves); const scope={roomId:'port',branchId:room.activeBranchId};
  const user=room.snapshot.cast.find(c=>c.control==='user-only').characterId; let reply='';
  const gen=new ChatGeneration(new Generate({connection:()=>'layla-bridge',stream:async()=>({content:reply,terminal:'confirmed'})},saves),saves,{...normalOptions,...(excerpt&&{excerpt:true})});
  const stats=[]; let prev=null,prevOmitted=0,ms=0;
  for(let i=0;i<n;i++){
    const row=turns[i%turns.length];
    if(i===5){ await chat.confirm({...scope,id:'th',text:secret+'を隠している。',mode:'thought',actorId:user}); }
    await chat.confirm({...scope,id:'t'+i,text:swap(row[1]),mode:row[0]==='a'?'action':'dialogue',actorId:user});
    reply=row.slice(2).map(([who,s])=>swap(who)+'「'+swap(s)+'」').join('\n');
    const t0=performance.now(); const {request,budget}=gen.preview(scope); ms+=performance.now()-t0;
    const g=await gen.run(scope,true,'t'+i); assert.deepEqual(g.request,request);
    const u=g.turn.usage; assert.ok(u.after+u.reserve<=u.limit); assert.equal(u.after,messageCost(request)+16);
    assert.ok(!JSON.stringify(request).includes(secret));
    let k=0; if(prev)while(k<prev.length&&prev[k].content===request[k]?.content)k++;
    const common=prev?messageCost(request.slice(0,k)):0; const cleanup=u.omitted!==prevOmitted;
    if(prev&&!cleanup)assert.equal(k,prev.length,'整理のない回は前回の続き');
    stats.push({fresh:messageCost(request)-common,total:u.after,omitted:u.omitted,cleanup,turns:u.turns-u.omitted,ex:budget.sections.会話の抜粋??0});
    prev=[...request]; prevOmitted=u.omitted;
    await gen.accept(scope,g.id,undefined,true);
    prev.push({role:'assistant',content:saves.snapshot().messages.at(-1).sent.content});
  }
  return {disk,saves,chat,scope,gen,stats,user,ms:ms/n};
}
test('自動抜粋：120往復での連続性・予算・秘密語・復元・分岐・再試行',async t=>{
  const a=await play(false), b=await play(true);
  const med=x=>{const s=[...x].sort((p,q)=>p-q);return s[Math.floor((s.length-1)/2)];};
  for(const [name,r] of [['現行',a],['自動抜粋',b]]){
    const s=r.stats.slice(1), c=s.filter(x=>x.cleanup);
    t.diagnostic(name+' 整理 '+c.length+'回／毎回の新規 中央値 '+med(s.map(x=>x.fresh))+'／整理の回の新規 中央値 '+med(c.map(x=>x.fresh))+' 最大 '+Math.max(...c.map(x=>x.fresh))+'／送信量の最大 '+Math.max(...s.map(x=>x.total))+'／整理直後に残る往復 '+c.map(x=>x.turns).join(',')+'／抜粋の概算 '+c.map(x=>x.ex).join(',')+'／送信内容の組み立て '+r.ms.toFixed(1)+' ms');
  }
  await b.chat.confirm({...b.scope,id:'end',text:'少し考えます。',mode:'dialogue',actorId:b.user});
  const before=b.gen.preview(b.scope).request;
  t.diagnostic(before[0].content.slice(before[0].content.indexOf('【以前の会話の抜粋】')).split('\n').slice(0,40).join(' / '));
  // 再起動・復元
  const again=new Saves(b.disk); await again.open();
  const copy=new Saves(new MemoryStorage()); await copy.open();
  const pack=await decodeBackup(await exportBackup(again.snapshot(),new Date().toISOString())); await copy.restore(pack.dataset,copy.revision,'r',new Date().toISOString());
  for(const s of [again,copy]){ const g=new ChatGeneration(new Generate({connection:()=>'layla-bridge',stream:async()=>({content:'',terminal:'confirmed'})},s),s,{...normalOptions,excerpt:true}); assert.deepEqual(g.preview(b.scope).request,before); }
  // 分岐：分岐点より後の親の発言は抜粋に入らない
  const root=b.scope.branchId; b.saves.edit(d=>{d.branches.push({...meta('kid'),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),roomId:'port',name:'子',fork:{branchId:root,messageId:'t60'}});d.rooms[0].activeBranchId='kid';}); await b.saves.flush();
  const kid={roomId:'port',branchId:'kid'}; await b.chat.confirm({...kid,id:'k1',text:'別の道を考えます。',mode:'dialogue',actorId:b.user});
  const child=b.gen.preview(kid).request[0].content; assert.ok(child.includes('以前の会話の抜粋')); assert.ok(!/左利き|槙野|九時のバス/.test(child));
  // 再試行でも同じ抜粋
  const g1=await b.gen.run(kid,true,'k1'); const g2=await b.gen.run(kid,true,'k1',g1.id); assert.deepEqual(g1.request,g2.request);
});
test('自動抜粋：整理の後も、送信文から読める事実が現行より多い',async t=>{
  // Presence in the request only. Whether the model uses a line is a separate, manual question.
  const visible=async excerpt=>{
    const {saves}=await play(excerpt,80); const rows=saves.snapshot().generations.sort((a,b)=>a.createdAt<b.createdAt?-1:1);
    return rows.map((g,i)=>{ const body=g.request.map(m=>m.content).join('\n'), past=facts.filter(f=>f.turn<=i);
      return {omitted:g.turn.usage.omitted,past:past.length,seen:past.filter(f=>body.includes(swap(f.key))).length}; });
  };
  const a=await visible(false), b=await visible(true); const from=a.findIndex(x=>x.omitted>0);
  const rate=r=>r.slice(from).reduce((s,x)=>s+x.seen,0)/r.slice(from).reduce((s,x)=>s+x.past,0);
  t.diagnostic('整理後の平均 現行 '+Math.round(rate(a)*100)+'%／自動抜粋 '+Math.round(rate(b)*100)+'%／80往復目 '+a[79].seen+' と '+b[79].seen+'（全'+a[79].past+'件）');
  assert.ok(rate(b)>rate(a)+0.1);
});
