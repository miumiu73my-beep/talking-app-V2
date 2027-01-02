import test from 'node:test';
import assert from 'node:assert/strict';
import { memoChange,memoView,nextInstant } from '../src/memory/fixed.ts';
import { comparisonScenarios } from '../src/diagnostics/comparison-scenarios.ts';
const snapshot=comparisonScenarios(2).find(s=>s.id==='harbor').snapshot;
const user=snapshot.cast.find(c=>c.control==='user-only').characterId;
const at=ms=>new Date(Date.parse('2027-01-02T00:00:00.000Z')+ms).toISOString();
const meta=(id,t)=>({id,createdAt:at(t),updatedAt:at(t),deletedAt:null});
const branch=(id,time,messageId)=>({...meta(id,0),createdAt:time,updatedAt:time,roomId:'r',name:id,fork:messageId?{branchId:'root',messageId}:null});
const M=['M1','M2','M3'].map((id,i)=>({...meta(id,i*100),roomId:'r',branchId:'root',sequence:i,state:'confirmed',origin:'user',generationId:null,editedFromId:null,
  display:[{kind:'dialogue',speakerId:user,text:'発言'+id}],sent:null,composition:{mode:'dialogue',actorId:user}}));
const root=branch('root',at(0));
const ctx=(branchId,n,branches,memories)=>({roomId:'r',branchId,snapshot,messages:M.slice(0,n),attempts:[],branches,memories});
const memo=(n,branches,memories,input,action,t)=>memoChange(ctx('root',n,branches,memories),{category:'預かり物',actorId:user,...input},action,at(t));
const active=(n,branches,memories)=>memoView(ctx('child',n,branches,memories)).active.map(m=>m.body);
test('分岐と訂正が同一ミリ秒でも、操作した順に見える',()=>{
  const a=memo(1,[root],[],{body:'旧',evidenceId:'M1'},'confirm',10);
  const first=branch('child',nextInstant('r',[root],[a],at(20)),'M1');
  const after=memo(1,[root,first],[a],{body:'新',replaces:a.id},'confirm',20);
  assert.deepEqual(active(1,[root,first],[a,after]),['旧']);
  const before=memo(1,[root],[a],{body:'新',replaces:a.id},'confirm',20);
  const later=branch('child',nextInstant('r',[root],[a,before],at(20)),'M1');
  assert.deepEqual(active(1,[root,later],[a,before]),['新']);
  assert.ok(nextInstant('r',[root],[a],at(-5000))>a.createdAt);        // 端末の時刻が戻った場合
});
test('誤記の訂正は過去からの分岐でも有効、物語の変化は持ち込まない',()=>{
  const a=memo(1,[root],[],{body:'誤記',evidenceId:'M1'},'confirm',10);
  for(const [change,want] of [['correction','訂正後'],['update','誤記']]){
    const b=memo(2,[root],[a],{body:'訂正後',replaces:a.id,change},'confirm',200);
    const child=branch('child',at(300),'M1');
    assert.deepEqual(active(1,[root,child],[a,b]),[want]);
    assert.deepEqual(active(2,[root,branch('child',at(300),'M2')],[a,b]),['訂正後']);
  }
  const gone=memo(2,[root],[a],{body:'誤記',replaces:a.id},'withdraw',200);
  assert.deepEqual(active(1,[root,branch('child',at(300),'M1')],[a,gone]),[]);
});
test('古い発言を後から登録しても、その発言以降の分岐で有効。旧データも移行なしで同じ',()=>{
  const a=memo(3,[root],[],{body:'後から登録',evidenceId:'M1'},'confirm',210);
  const child=branch('child',at(300),'M2');
  assert.deepEqual(active(2,[root,child],[a]),['後から登録']);
  const old={...a,memo:{...a.memo,anchorId:'M3'}};                      // 修正前の版が保存した形
  assert.deepEqual(active(2,[root,child],[old]),['後から登録']);
  const draft=memo(1,[root],[],{body:'下書き',evidenceId:'M1'},'draft',10);
  const ok=memo(3,[root],[draft],{body:'確認済み',replaces:draft.id},'confirm',210);
  assert.deepEqual(active(2,[root,child],[draft,ok]),['確認済み']);
  const manual=memo(3,[root],[],{body:'手入力'},'confirm',210);
  assert.deepEqual(active(2,[root,child],[manual]),[]);
});
