import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatGeneration, normalOptions } from '../src/application/chat-generation.ts';
import { Chat } from '../src/application/chat.ts';
import { Rooms } from '../src/application/rooms.ts';
import { Generate } from '../src/application/generate.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { decodeBackup, exportBackup } from '../src/core/domain/backup.ts';
import { meta, now } from './domain-fixture.js';

for(const mode of ['minimal','batch']) test((mode==='minimal'?'D-3':'F-1')+' 100 chat turns through simulated Layla, restore, retry and fork',async()=>{
  const disk=new MemoryStorage();
  let saves=new Saves(disk);
  await saves.open();
  await new Rooms(saves).harbor('port');
  const room=saves.roomRecord('port');
  const scope={roomId:'port',branchId:room.activeBranchId};
  let reply='', calls=0, wire;
  const make=()=>new ChatGeneration(new Generate({connection:()=> 'layla-bridge', stream:async request=>{
    calls++; wire=request;
    return {content:reply,terminal:'confirmed'};
  }},saves),saves,mode==='minimal'?{...normalOptions,historyMode:mode}:normalOptions);
  let gen=make();
  gen.setAutoAccept(scope,true);
  const add=(id,text,mode='dialogue')=>new Chat(saves).confirm({...scope,id,text,mode,actorId:mode==='direction'?null:room.snapshot.cast[2].characterId});
  let first=0,fixed,previous=0,changes=0;
  for(let i=1;i<=100;i++){
    if(i===1) await add('decision','石垣沿いの道を選びます。');
    if(i===70) {
      await add('private','秘密の琥珀','thought');
      await add('once','一度限りの灯台','direction');
    }
    await add('u'+i,'入力#'+i+'。'+'海'.repeat(64));
    reply='凪「応答#'+i+'。'+'霧'.repeat(100)+'」';
    const preview=gen.preview(scope);
    if(mode==='batch'){
      const b=preview.budget;
      assert.equal(b.extraOmitted,0);
      assert.ok(b.batchOmitted>=previous);
      const event=b.events.at(-1);
      if(event?.turn===i-1){
        assert.ok(event.before>8192*0.7 && event.after<=4096);
        assert.equal(b.batchOmitted,previous+event.removed);
        changes++;
      }else assert.equal(b.batchOmitted,previous);
      previous=b.batchOmitted;
    }
    const g=await gen.run(scope,true,'u'+i);
    const u=g.turn.usage;
    assert.equal(u.limit,8192);
    assert.ok(u.after+u.reserve<=8192);
    assert.equal(u.turns,i-1);
    assert.deepEqual(wire,g.request);
    fixed??=wire[0].content;
    assert.equal(wire[0].content,fixed);
    assert.ok(fixed.includes('海斗') && wire.at(-1).content.includes('入力#'+i+'。'));
    assert.equal(JSON.stringify(wire).includes('一度限りの灯台'),i===70);
    assert.ok(!JSON.stringify(wire).includes('秘密の琥珀'));
    if(u.omitted){
      first||=i;
      if(mode==='minimal') assert.ok(u.before+u.reserve>8192);
      else assert.equal(u.omitted,previous);
      assert.ok(!JSON.stringify(wire).includes('石垣沿いの道を選びます'));
    }else assert.equal(u.before,u.after);
    const prior=wire.slice(1,1+u.sentMessages);
    assert.equal(prior.length,2*(i-1-u.omitted)+(i>1&&!u.omitted?1:0));
    assert.equal(prior.at(-1)?.content.includes('応答#'+(i-1)+'。'),i===1?undefined:true);
    if(i===80){saves=new Saves(disk);await saves.open();gen=make();gen.setAutoAccept(scope,true);}
  }
  if(mode==='batch') assert.ok(changes>=3 && changes<15);
  assert.ok(first>2 && first<70);
  assert.equal(calls,100);
  const snapshot=saves.snapshot();
  assert.equal(snapshot.messages.length,203);
  const backup=await decodeBackup(await exportBackup(snapshot,now));
  await saves.restore(backup.dataset,saves.revision,'checkpoint',now);
  assert.deepEqual(saves.snapshot().messages,snapshot.messages);
  assert.deepEqual(saves.snapshot().generations,snapshot.generations);
  await add('more','確認して。');
  reply='凪「未採用です。」';
  const discarded=await gen.run(scope,true,'more');
  await gen.discard(scope,discarded.id);
  reply='海斗「藍さんが選んだ道は確かに安全そうだね。」';
  const retry=await gen.run(scope,true,'more',discarded.id);
  assert.deepEqual(retry.request,discarded.request);
  assert.ok(!gen.review(scope,retry.id).warning);
  await gen.accept(scope,retry.id);
  saves.edit(data=>{
    data.branches.push({...meta('fork'),roomId:'port',name:'分岐',fork:{branchId:scope.branchId,messageId:snapshot.messages[3].id}});
    data.rooms[0].activeBranchId='fork';
  });
  await saves.flush();
  scope.branchId='fork';
  await add('child','分岐入力');
  const child=await gen.run(scope,true,'child');
  assert.ok(JSON.stringify(child.request).includes('入力#2。'));
  assert.doesNotMatch(JSON.stringify(child.request),/入力#3。|未採用/);
  await gen.discard(scope,child.id);
  gen.setContextLength(256);
  await assert.rejects(gen.run(scope,true,'child',child.id),/固定設定/);
  gen.setContextLength(8192);
  await add('huge','波'.repeat(9000));
  await assert.rejects(gen.run(scope,true,'huge'),/今回の入力/);
  assert.equal(calls,103);
});

test('exact budget fits, one unit lower evicts one whole turn and never grouped current inputs',async()=>{
  const {selectHistory}=await import('../src/llm/context-budget.ts');
  const row=(content,role='user')=>({content,role});
  const fixed={rules:'指示',world:'世界',cast:'配役',opening:''};
  const parts={fixed:[row('固定','system')],confirmed:[row('過去'),row('答え','assistant'),row('直近'),row('返事','assistant'),row('今回の指示')],variable:[],input:row('最新')};
  const budget=limit=>selectHistory(fixed,parts,[2,4],limit,768);
  const limit=budget(8192).input+768;
  assert.equal(budget(limit).usage.omitted,0);
  const {usage}=budget(limit-1);
  assert.equal(usage.omitted,1);
  assert.equal(usage.omittedMessages,2);
  assert.equal(usage.current,budget(limit).usage.current);
  assert.equal(usage.after+768<=limit-1,true);
});

test('F-1: strict 70%, target 50%, request-only exceptions and irreducible costs',async()=>{
  const {selectHistory}=await import('../src/llm/context-budget.ts');
  const fixed={rules:'',world:'',cast:'',opening:''};
  const row=cost=>({role:'user',content:'海'.repeat(cost-8)});
  const select=(costs,input=10,base=100)=>selectHistory(fixed,{
    fixed:[row(base-66)],confirmed:[...costs.map(row),row(10)],variable:[],input:row(input),
  },costs.map((_,i)=>i+1),1000,50,'batch');
  assert.equal(select([201,199,200]).batchOmitted,0);
  const clean=select([201,199,201]);
  assert.deepEqual(clean.events,[{turn:3,before:701,after:500,removed:1}]);
  const long=select([201,199,201],491);
  assert.deepEqual(long.events,clean.events);
  assert.equal(long.extraOmitted,1);
  assert.equal(long.usage.current,501);
  assert.equal(select([201,199,201],490).extraOmitted,0);
  assert.equal(select([201,199,201],891).reason,'history');
  assert.equal(select([201,199,201],890).reason,null);
  assert.equal(select([201,199,201],890).extraOmitted,2);
  const large=select([100,610]);
  assert.equal(large.usage.history,610);
  assert.equal(large.reason,null);
  assert.equal(select([10,10],10,1001).reason,'fixed');
  assert.equal(select([10,10],10,720).usage.history,10);
});
