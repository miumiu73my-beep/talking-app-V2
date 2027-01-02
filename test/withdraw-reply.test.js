import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatGeneration,normalOptions } from '../src/application/chat-generation.ts';
import { Generate } from '../src/application/generate.ts';
import { Rooms } from '../src/application/rooms.ts';
import { Chat } from '../src/application/chat.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { decodeBackup,exportBackup } from '../src/core/domain/backup.ts';
test('直前の応答を取り消して同じ入力から作り直す',async()=>{
  const disk=new MemoryStorage(); const saves=new Saves(disk); await saves.open(); await new Rooms(saves).harbor('port');
  const room=saves.roomRecord('port'); const chat=new Chat(saves); const scope={roomId:'port',branchId:room.activeBranchId};
  const user=room.snapshot.cast.find(c=>c.control==='user-only').characterId; let n=0; const wires=[];
  const gen=new ChatGeneration(new Generate({connection:()=>'layla-bridge',stream:async r=>{wires.push(r.map(m=>m.content));return {content:'凪「返事その'+(++n)+'です。」',terminal:'confirmed'};}},saves),saves,normalOptions);
  const input=(id,text)=>chat.confirm({...scope,id,text,mode:'dialogue',actorId:user});
  await input('a','おはようございます。'); let g=await gen.run(scope,true,'a'); await gen.accept(scope,g.id,undefined,true);
  await input('b','今日は何を届けますか。'); g=await gen.run(scope,true,'b'); await gen.accept(scope,g.id,undefined,true);
  const wrong=saves.snapshot().messages.at(-1);
  await assert.rejects(gen.run(scope,true,'b'));
  await saves.withdrawReply(scope,wrong.id);
  const again=await gen.run(scope,true,'b'); await gen.accept(scope,again.id,undefined,true);
  assert.deepEqual(wires[2],wires[1]);                       // 作り直しは前回と同じ送信文（先頭から一致）
  await input('c','わかりました。'); const next=await gen.run(scope,true,'c');
  assert.ok(!JSON.stringify(next.request).includes('返事その2')); assert.ok(JSON.stringify(next.request).includes('返事その3'));
  await gen.accept(scope,next.id,undefined,true);
  const saved=saves.snapshot(); assert.equal(saved.generations.length,4); assert.ok(saved.messages.find(m=>m.id===wrong.id).deletedAt);
  await assert.rejects(saves.withdrawReply(scope,saved.messages[1].id),/直前/);
  const reopened=new Saves(disk); await reopened.open();
  const b=await decodeBackup(await exportBackup(reopened.snapshot(),new Date().toISOString())); const r=new Saves(new MemoryStorage()); await r.open(); await r.restore(b.dataset,r.revision,'x',new Date().toISOString());
  assert.deepEqual(r.snapshot().messages,saved.messages);
});

test('応答を取り消しても、手入力のメモは残り、後から作る分岐でも有効',async()=>{
  const saves=new Saves(new MemoryStorage()); await saves.open(); await new Rooms(saves).harbor('port');
  const room=saves.roomRecord('port'); const chat=new Chat(saves); const scope={roomId:'port',branchId:room.activeBranchId};
  const user=room.snapshot.cast.find(c=>c.control==='user-only').characterId; let n=0;
  const gen=new ChatGeneration(new Generate({connection:()=>'layla-bridge',stream:async()=>({content:'凪「返事その'+(++n)+'です。」',terminal:'confirmed'})},saves),saves,normalOptions);
  const input=(id,text)=>chat.confirm({...scope,id,text,mode:'dialogue',actorId:user});
  await input('a','おはようございます。'); let g=await gen.run(scope,true,'a'); await gen.accept(scope,g.id,undefined,true);
  const reply=saves.snapshot().messages.at(-1);
  await saves.changeMemo(scope,{category:'予定',body:'手入力'},'confirm');
  await saves.changeMemo(scope,{category:'提案',body:'応答が根拠',evidenceId:reply.id},'confirm');
  await saves.withdrawReply(scope,reply.id);
  const bodies=(s,branchId)=>s.memoList({roomId:'port',branchId}).entries.map(e=>e.row.body);
  assert.deepEqual(bodies(saves,scope.branchId),['手入力']);
  g=await gen.run(scope,true,'a'); await gen.accept(scope,g.id,undefined,true); await input('b','では、行きましょう。');
  const data=saves.snapshot(); const live=data.messages.filter(m=>!m.deletedAt); const time=new Date(Date.now()+1000).toISOString();
  const parent=data.branches.find(b=>b.id===scope.branchId);
  for(const [id,at] of [['after',live.at(-1)],['before',live[0]]])
    data.branches.push({...parent,id,name:id,createdAt:time,updatedAt:time,fork:{branchId:parent.id,messageId:at.id}});
  const r=new Saves(new MemoryStorage()); await r.open(); await r.restore(data,r.revision,'x',new Date().toISOString());
  assert.deepEqual(bodies(r,'after'),['手入力']); assert.deepEqual(bodies(r,'before'),[]);
});

test('取り消した後に進行指示を足しても、続けて取り消しても、同じ入力から作り直せる',async()=>{
  const saves=new Saves(new MemoryStorage()); await saves.open(); await new Rooms(saves).harbor('port');
  const room=saves.roomRecord('port'); const chat=new Chat(saves); const scope={roomId:'port',branchId:room.activeBranchId};
  const user=room.snapshot.cast.find(c=>c.control==='user-only').characterId; let n=0;
  const gen=new ChatGeneration(new Generate({connection:()=>'layla-bridge',stream:async()=>({content:'凪「返事その'+(++n)+'です。」',terminal:'confirmed'})},saves),saves,normalOptions);
  const input=(id,text,mode='dialogue')=>chat.confirm({...scope,id,text,mode,actorId:mode==='direction'?null:user});
  const answer=async()=>{const g=await gen.run(scope,true,gen.offer(scope).targetId); await gen.accept(scope,g.id,undefined,true); return g;};
  const last=()=>saves.snapshot().messages.filter(m=>!m.deletedAt).at(-1).id;
  await input('a','今日は何を届けますか。'); await answer(); await saves.withdrawReply(scope,last());
  await input('d','海斗に答えさせる。','direction'); const g=await answer(); const sent=JSON.stringify(g.request);
  assert.ok(sent.includes('今日は何を届けますか。')&&sent.includes('海斗に答えさせる。')&&!sent.includes('返事その1'));
  for(let i=0;i<2;i++){ await saves.withdrawReply(scope,last()); const t=gen.offer(scope).targetId; const r=await gen.run(scope,true,t); await gen.accept(scope,r.id,undefined,true); }
  await assert.rejects(saves.withdrawReply(scope,'a'),/直前/);
  assert.deepEqual(saves.chatHistory(scope).rows.map(m=>m.display[0].text),['今日は何を届けますか。','海斗に答えさせる。','返事その4です。']);
});

test('既存の子分岐が引き継ぐ応答・固定メモを保護し、分岐後の親だけの取り消しは許可',async()=>{
  const disk=new MemoryStorage(), saves=new Saves(disk);
  await saves.open();
  await new Rooms(saves).harbor('port');
  const room=saves.roomRecord('port'), chat=new Chat(saves);
  const scope={roomId:'port',branchId:room.activeBranchId};
  const actorId=room.snapshot.cast.find(c=>c.control==='user-only').characterId;
  const gen=new ChatGeneration(new Generate({connection:()=>'layla-bridge',
    stream:async()=>({content:'凪「灯台の鍵を預かりました。」',terminal:'confirmed'})},saves),saves,normalOptions);
  const input=(id,text,mode='dialogue')=>chat.confirm({...scope,id,text,mode,actorId:mode==='direction'?null:actorId});
  async function answer(id){
    const g=await gen.run(scope,true,id);
    await gen.accept(scope,g.id,undefined,true);
    return saves.snapshot().messages.at(-1);
  }
  await input('a','鍵をお願いします。');
  const shared=await answer('a');
  await saves.changeMemo(scope,{category:'提案',body:'凪が鍵を預かった',evidenceId:shared.id},'confirm');
  const child={...scope,branchId:'child'};
  const time=new Date(Date.now()+1000).toISOString();
  saves.edit(d=>d.branches.push({...d.branches[0],id:'child',name:'子',createdAt:time,updatedAt:time,
    fork:{branchId:scope.branchId,messageId:shared.id}}));
  await saves.flush();
  const view=s=>[s.chatHistory(child).rows,s.memoSection(child)];
  const before=view(saves);
  assert.match(before[1],/凪が鍵/);
  await assert.rejects(saves.withdrawReply(scope,shared.id),/子分岐/);
  await assert.rejects(saves.withdrawReply(child,shared.id),/直前/);
  assert.deepEqual(view(saves),before);
  await input('b','灯台へ向かいましょう。');
  await input('dir','凪が答える。','direction');
  const own=await answer('dir');
  const release=saves.beginGeneration();
  await assert.rejects(saves.withdrawReply(scope,own.id));
  release();
  let blocked=true;
  saves.attachComparisonGuard(()=>blocked);
  await assert.rejects(saves.withdrawReply(scope,own.id));
  blocked=false;
  await saves.withdrawReply(scope,own.id);
  assert.ok(chat.candidates(scope)[0].withdrawn);
  assert.deepEqual(view(saves),before);
  assert.equal(gen.offer(scope).count,2);
  const redo=await answer('dir');
  const data=saves.snapshot();
  assert.deepEqual(data.generations.at(-1).request,data.generations.at(-2).request);
  assert.ok(redo.sequence>own.sequence);
  const reopened=new Saves(disk); await reopened.open();
  const copy=new Saves(new MemoryStorage()); await copy.open();
  await copy.restore((await decodeBackup(await exportBackup(reopened.snapshot(),time))).dataset,copy.revision,'restore',time);
  for(const s of [reopened,copy]){
    assert.deepEqual(view(s),before);
    assert.deepEqual(s.snapshot().memories,data.memories);
  }
});
