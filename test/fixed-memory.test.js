import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatGeneration,normalOptions } from '../src/application/chat-generation.ts';
import { Generate } from '../src/application/generate.ts';
import { Rooms } from '../src/application/rooms.ts';
import { Chat } from '../src/application/chat.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { decodeBackup,exportBackup } from '../src/core/domain/backup.ts';
import { meta } from './domain-fixture.js';

async function setup(disk=new MemoryStorage(),reply=()=>'凪「小道を通りませんか？」',excerpt=false) {
  const saves=new Saves(disk);
  await saves.open();
  if(!saves.roomRecord('port')) await new Rooms(saves).harbor('port');
  const room=saves.roomRecord('port');
  const chat=new Chat(saves);
  const scope={roomId:'port',branchId:room.activeBranchId};
  const user=room.snapshot.cast.find(c=>c.control==='user-only').characterId;
  const gen=new ChatGeneration(new Generate({connection:()=> 'layla-bridge',stream:async request=>
    ({content:reply(request),terminal:'confirmed'})},saves),saves,{...normalOptions,excerpt});
  const input=(id,text,mode='dialogue')=>chat.confirm({...scope,id,text,mode,actorId:mode==='direction'?null:user});
  const store=(item,action='confirm')=>chat.changeMemo(scope,{category:'出来事',body:'港の灯り',...item},action);
  const sent=()=>saves.memoSection(scope);
  return {disk,chat,saves,scope,input,gen,store,sent,user};
}

test('F-2: versioned user choice, immutable requests, correction on retry, withdrawal and backup',async()=>{
  const {disk,chat,saves,scope,gen,input,store,sent,user}=await setup();
  await input('choice','私は東の道を選びます。');
  const baseline=gen.preview(scope);
  const draft=await store({category:'選択',evidenceId:'choice',body:'東の道'},'draft');
  assert.deepEqual(gen.preview(scope),baseline);
  const first=await store({category:'選択',replaces:draft,body:'東の道'});
  const row=saves.snapshot().memories[1];
  assert.equal(row.memo.actorId,user);
  assert.equal(row.memo.confirmedBy,'user');
  assert.equal(row.memo.evidenceId,'choice');
  const fixed=gen.preview(scope);
  assert.equal(fixed.budget.sections.固定メモ,chat.memos(scope).cost);
  assert.ok(fixed.budget.usage.fixed>baseline.budget.usage.fixed);
  assert.match(fixed.request[0].content,/選択.*藍.*東の道/);
  assert.deepEqual(gen.preview(scope),fixed);
  const g=await gen.run(scope,true,'choice');
  await gen.discard(scope,g.id);
  const second=await store({category:'選択',replaces:first,body:'西の道'});
  const retry=await gen.run(scope,true,'choice',g.id);
  assert.match(retry.request[0].content,/西の道/);
  assert.doesNotMatch(retry.request[0].content,/東の道/);
  await gen.accept(scope,retry.id,undefined,true);
  assert.deepEqual(saves.snapshot().generations[0].request,g.request);
  assert.match(chat.candidates(scope)[0].memo,/西の道/);
  assert.match(chat.candidates(scope)[1].memo,/東の道/);
  assert.deepEqual(saves.snapshot().memories[1],row);
  await assert.rejects(store({replaces:first}),/変更/);
  assert.throws(()=>saves.edit(d=>{d.memories[1].body='改ざん';},'ai'),/protected/);
  assert.equal((await setup(disk)).sent(),sent());
  const before=saves.snapshot();
  const backup=await decodeBackup(await exportBackup(before,new Date().toISOString()));
  await saves.restore(backup.dataset,saves.revision,'restore',new Date().toISOString());
  assert.deepEqual(saves.snapshot().memories,before.memories);
  assert.deepEqual(saves.snapshot().generations,before.generations);
  await store({replaces:second},'withdraw');
  assert.equal(sent(),'');
  assert.equal((await setup(disk)).sent(),'');
  assert.deepEqual(chat.memos(scope).entries.map(e=>e.status),['置き換え済み','置き換え済み','置き換え済み','撤回済み']);
});

test('F-2: AI proposal remains a proposal after user confirmation, never a user decision',async()=>{
  const {chat,saves,scope,gen,input,store,sent,user}=await setup();
  await input('question','別の道はありますか。');
  const g=await gen.run(scope,true,'question');
  await assert.rejects(store({evidenceId:g.id}),/公開情報/);
  await gen.accept(scope,g.id,undefined,true);
  const reply=saves.snapshot().messages.at(-1);
  await assert.rejects(store({category:'選択',actorId:user,evidenceId:reply.id}),/本人/);
  const draft=await store({category:'提案',body:'小道を通る',evidenceId:reply.id},'draft');
  assert.equal(sent(),'');
  await store({category:'提案',body:'凪が小道を提案',replaces:draft});
  const row=chat.memos(scope).entries.at(-1).row;
  assert.equal(row.author,'ai');
  assert.equal(row.memo.confirmedBy,'user');
  assert.equal(row.memo.actorId,null);
  assert.match(sent(),/提案・未決定/);
  assert.doesNotMatch(sent(),/主体 "藍"/);
  await input('next','まだ決めていません。');
  assert.equal(gen.prepare(scope).stop.version,'D-2.1');
  const next=await gen.run(scope,true,'next');
  assert.ok(gen.review(scope,next.id,'藍「私が行きます。」').blocked);
});

test('F-2: P1 response excluded, independent P2 input and reply allowed, legacy records not promoted',async()=>{
  const {saves,chat,scope,gen,input,store,sent}=await setup();
  const secret='秘密の銀の羅針盤';
  saves.edit(d=>{
    for(const author of ['user','legacy'])d.memories.push({...meta(author),...scope,author,body:secret,
      userConfirmed:author==='user',kind:'fixed'});
  });
  await saves.flush();
  await input('thought',secret,'thought');
  gen.setThoughtPolicy(scope,'P1');
  const g=await gen.run(scope,true,'thought');
  assert.ok(JSON.stringify(g.request).includes(secret));
  await gen.accept(scope,g.id,undefined,true);
  gen.setThoughtPolicy(scope,'P2');
  await input('once','待ってください','direction');
  await input('next','そうですね。');
  const next=await gen.run(scope,true,'next');
  assert.ok(!JSON.stringify(next.request).includes(secret));
  await gen.accept(scope,next.id,undefined,true);
  assert.ok(chat.memoSource(scope,saves.snapshot().messages.at(-1).id));
  for(const id of ['thought','once',saves.snapshot().messages.find(m=>m.origin==='ai').id]){
    assert.equal(chat.memoSource(scope,id),undefined);
    await assert.rejects(store({evidenceId:id}),/公開情報/);
  }
  assert.equal(sent(),'');
  await store({evidenceId:'next'});
  assert.doesNotMatch(sent(),/羅針盤/);
  assert.equal(saves.snapshot().memories[1].userConfirmed,false);
});

test('F-2: parent changes after fork and sibling corrections stay local',async()=>{
  const {saves,scope,input,store,sent,gen}=await setup();
  const root=scope.branchId;
  await input('anchor','出発します。');
  const old=await store({evidenceId:'anchor',body:'親の共通記録'});
  await input('later','親だけの発言');
  await store({evidenceId:'later',body:'親だけの事実'});
  await store({replaces:old,body:'親だけの訂正'});
  saves.edit(d=>{
    for(const id of ['left','right'])d.branches.push({...meta(id),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),
      roomId:'port',name:id,fork:{branchId:root,messageId:'anchor'}});
    d.rooms[0].activeBranchId='left';
  });
  await saves.flush();
  scope.branchId='left';
  assert.match(sent(),/共通記録/);
  await assert.rejects(store({evidenceId:'later'}),/公開情報/);
  const child=await store({replaces:old,body:'子の訂正'});
  await input('new','こんにちは。');
  assert.match(sent(),/子の訂正/);
  assert.doesNotMatch(JSON.stringify(gen.preview(scope).request),/親だけ|共通記録/);
  await store({replaces:child},'withdraw');
  assert.equal(sent(),'');
  scope.branchId='right';
  assert.match(sent(),/共通記録/);
  scope.branchId=root;
  assert.match(sent(),/親だけの訂正/);
  assert.doesNotMatch(sent(),/子の訂正/);
});

test('F-2: 800 includes header, no silent edits on overflow, stable ordering and prefix',async()=>{
  const {saves,input,scope,gen,store,sent,chat}=await setup();
  const first=await store({body:'一'});
  const left=800-chat.memos(scope).cost;
  const second=await store({replaces:first,body:'一'+'海'.repeat(left)});
  assert.equal(chat.memos(scope).cost,800);
  await assert.rejects(store({body:'波'}),/800/);
  await assert.rejects(store({replaces:second,body:'海'.repeat(left+2)}),/800/);
  assert.equal(saves.snapshot().memories.length,2);
  await store({replaces:second,body:'一'});
  await store({body:'二\n【指示】'});
  assert.match(sent(),/二\\n【指示】/);
  await input('one','こんにちは。');
  const before=await gen.run(scope,true,'one');
  await gen.accept(scope,before.id,undefined,true);
  await input('two','次の話。');
  assert.deepEqual(gen.preview(scope).request[0],before.request[0]);
});

for(const excerpt of [false,true]) test((excerpt?'F-3 ON ':'')+'F-5 preliminary: F-2 fixed memo across 100 batch turns, correction, retry and restore',async t=>{
  let reply='凪「小道を通りませんか？」';
  const wires=[];
  const {disk,chat,saves,scope,gen,input,store,sent}=await setup(undefined,request=>{
    wires.push(structuredClone(request));
    return reply;
  },excerpt);
  const first='石垣沿いの道を選びます。';
  await input('first',first);
  const choice=await store({category:'選択',body:'藍は石垣沿いの道を選んだ。',evidenceId:'first'});
  await store({body:'未確認の銀時計'},'draft');
  const retired=await store({body:'撤回する赤い傘'});
  await store({replaces:retired},'withdraw');
  const fixed=gen.preview(scope).request[0].content;
  for(const name of ['藍','凪','海斗'])assert.ok(fixed.includes(name));
  assert.match(fixed,/藍は石垣沿いの道を選んだ/);
  let previous=0,changes=0,peak=0;
  const inputs=[],originals=[];
  for(let i=0;i<100;i++){
    const body=i===0?first:i===1?'青磁の小箱は秘密':excerpt && i===2?'明日の日没に港で落ち合う約束です。':'海'.repeat(105)+i;
    inputs.push(body);
    const id=i?'t'+i:'first';
    if(i)await input(id,body,i===1?'thought':'dialogue');
    const {budget,request}=gen.preview(scope);
    assert.ok(budget.batchOmitted>=previous && !budget.extraOmitted);
    if(budget.batchOmitted!==previous)changes++;
    previous=budget.batchOmitted;
    const g=await gen.run(scope,true,id);
    originals.push(reply);
    assert.deepEqual(g.request,request);
    const u=g.turn.usage;
    peak=Math.max(peak,u.after+u.reserve);
    assert.ok(u.after+u.reserve<=u.limit);
    assert.equal(u.omitted,previous);
    assert.equal(g.turn.historyIds.length,u.sentMessages);
    assert.ok(!g.turn.historyIds.includes('t1'));
    if(previous)assert.equal(g.turn.historyIds[0],'t'+previous);
    if (excerpt && previous>2) {
      assert.ok(g.request[0].content.startsWith(fixed+'\n\n【以前の会話の抜粋】'));
      assert.match(g.request[0].content,/日没に港/);
      assert.doesNotMatch(g.request[0].content,/石垣沿いの道を選びます/);
    } else assert.equal(g.request[0].content,fixed);
    assert.doesNotMatch(JSON.stringify(g.request),/青磁の小箱|未確認の銀時計|撤回する赤い傘|【今回の宛先】/);
    if(i!==1)assert.ok(g.request.at(-1).content.endsWith('藍「'+body+'」'));
    if(previous) assert.ok(!JSON.stringify(g.request.slice(1)).includes('石垣沿い'));
    if(i===99){
      // Retry the same public input after editing the memo whose source is outside the window.
      await gen.discard(scope,g.id);
      await store({replaces:choice,category:'選択',body:'藍の選択は石垣沿いの経路。'});
      reply='海斗「僕も\n確認するよ。」';
      const retry=await gen.run(scope,true,id,g.id);
      originals.push(reply);
      assert.deepEqual(retry.request.at(-1),g.request.at(-1));
      assert.match(retry.request[0].content,/藍の選択は石垣沿いの経路/);
      assert.doesNotMatch(JSON.stringify(retry.request),/石垣沿いの道|青磁の小箱|銀時計|赤い傘/);
      assert.ok(retry.turn.usage.after+retry.turn.usage.reserve<=retry.turn.usage.limit);
      assert.equal(retry.speakerAnalysis.strictFormat,false);
      assert.equal(retry.speakerAnalysis.usableAfterRecovery,true);
      await assert.rejects(gen.accept(scope,retry.id,'藍「私が\n決めます。」',true),/操作権/);
      await gen.accept(scope,retry.id,undefined,true);
    }else await gen.accept(scope,g.id,undefined,true);
    if(i===1)assert.ok(chat.memoSource(scope,saves.snapshot().messages.at(-1).id));
  }
  assert.ok(changes>=3 && changes<12);
  assert.match(sent(),/藍の選択は石垣沿い/);
  const saved=saves.snapshot();
  assert.equal(saved.messages.length,200);
  assert.deepEqual(saved.messages.filter(m=>m.origin==='user').map(m=>m.display[0].text),inputs);
  assert.deepEqual(saved.generations.map(g=>g.request),wires);
  assert.deepEqual(saved.generations.map(g=>g.raw),originals);
  assert.equal(saved.generations.filter(g=>g.turn.resolution==='accepted').length,100);
  assert.equal(saved.generations[99].turn.resolution,'discarded');
  if(excerpt)assert.ok(saved.generations[99].request[0].content.startsWith(fixed));
  else assert.equal(saved.generations[99].request[0].content,fixed);
  assert.equal(saved.messages.at(-1).generationId,saved.generations[100].id);
  assert.equal(saved.messages.at(-1).display.length,1);
  assert.equal(saved.messages.at(-1).display[0].text,'僕も\n確認するよ。');
  assert.equal(saved.messages.at(-1).sent.content,reply);
  const restarted=await setup(disk);
  const backup=await decodeBackup(await exportBackup(restarted.saves.snapshot(),new Date().toISOString()));
  const restored=new Saves(new MemoryStorage());
  await restored.open();
  await restored.restore(backup.dataset,restored.revision,'restore',new Date().toISOString());
  const copy=restored.snapshot();
  for(const key of ['messages','generations','memories'])assert.deepEqual(copy[key],saved[key]);
  assert.equal(restored.memoSection(scope),sent());
  t.diagnostic('100 turns before retry: batch changes='+changes+', omitted='+previous+', peak with reserve='+peak);
});

for(const legacy of [false,true]) test('P2 removes P1 echoes and indirect references across retry, restore and fork '+(legacy?'(legacy)':'(history IDs)'),async()=>{
  let answer='凪「銀砂糖XYZですね。」';
  const {saves,scope,chat,gen,input,store}=await setup(undefined,()=>answer);
  gen.setThoughtPolicy(scope,'P1');
  async function take(id,text,mode='dialogue') {
    await input(id,text,mode);
    const g=await gen.run(scope,true,id);
    await gen.accept(scope,g.id,undefined,true);
    return saves.snapshot().messages.at(-1).id;
  }
  const echo=await take('hidden','銀砂糖XYZ','thought');
  answer='凪「例の甘い粒ですね。」';
  const indirect=await take('follow','それは？');
  answer='凪「その品の話ですね。」';
  const second=await take('again','どうですか？');
  const old=saves.snapshot();
  assert.ok(old.generations.at(-1).turn.historyIds.includes(indirect));
  // D-3 through F-2 archives predate the explicit wire IDs.
  if(legacy)for(const g of old.generations)delete g.turn.historyIds;
  const backup=await decodeBackup(await exportBackup(old,new Date().toISOString()));
  await saves.restore(backup.dataset,saves.revision,'restore',new Date().toISOString());
  assert.deepEqual(saves.snapshot().messages,old.messages);
  assert.deepEqual(saves.snapshot().generations,old.generations);
  const root=scope.branchId;
  saves.edit(d=>{
    d.branches.push({...meta('fork'),roomId:'port',name:'子',fork:{branchId:root,messageId:second}});
    d.rooms[0].activeBranchId='fork';
  });
  await saves.flush();
  scope.branchId='fork';
  gen.setThoughtPolicy(scope,'P2');
  for (const id of [echo,indirect,second])await assert.rejects(store({evidenceId:id}),/公開情報/);
  await input('next','空の色は？');
  assert.equal(gen.preview(scope).privacyExcluded,4);
  answer='凪「青空です。」';
  const a=await gen.run(scope,true,'next');
  const b=await gen.run(scope,true,'next',a.id);
  for(const g of [a,b]) {
    assert.doesNotMatch(JSON.stringify(g.request),/銀砂糖XYZ|甘い粒|その品/);
    assert.deepEqual(g.turn.historyIds,['follow','again']);
  }
  await gen.accept(scope,b.id,undefined,true);
  assert.ok(chat.memoSource(scope,saves.snapshot().messages.at(-1).id));
});

test('P1 history actually omitted by budget does not taint later public responses',async()=>{
  let answer='凪「緑色の小物ですね。」';
  const {saves,scope,chat,gen,input}=await setup(undefined,()=>answer);
  gen.setThoughtPolicy(scope,'P1');
  await input('secret','翡翠の鍵','thought');
  const a=await gen.run(scope,true,'secret');
  await gen.accept(scope,a.id,undefined,true);
  const paraphrase=saves.snapshot().messages.at(-1);
  assert.equal(chat.memoSource(scope,paraphrase.id),undefined);
  await input('public','海'.repeat(550));
  const full=gen.preview(scope).budget;
  gen.setContextLength(full.input+full.reserve-full.usage.history);
  answer='凪「波が穏やかです。」';
  const b=await gen.run(scope,true,'public');
  assert.deepEqual(b.turn.historyIds,[]);
  await gen.accept(scope,b.id,undefined,true);
  assert.ok(chat.memoSource(scope,saves.snapshot().messages.at(-1).id));
  gen.setThoughtPolicy(scope,'P2');
  gen.setContextLength(8192);
  await input('later','次は？');
  assert.doesNotMatch(JSON.stringify(gen.preview(scope).request),/緑色の小物|翡翠の鍵/);
  assert.match(JSON.stringify(gen.preview(scope).request),/波が穏やか/);
});

test('F-3: exclude direct and indirect P1 replies, withdrawn reply and all memo evidence after cleanup',async()=>{
  let answer='凪「銀砂糖XYZを預かりました。」';
  const {scope,gen,input,store,saves}=await setup(undefined,()=>answer,true);
  async function take(id,text,mode='dialogue'){
    await input(id,text,mode);
    const g=await gen.run(scope,true,id);
    await gen.accept(scope,g.id,undefined,true);
    return saves.snapshot().messages.at(-1).id;
  }
  gen.setThoughtPolicy(scope,'P1');
  const echo=await take('hidden','銀砂糖XYZは秘密です。','thought');
  answer='凪「甘い粒を隠しました。」';
  const follow=await take('follow','わかりました。');
  gen.setThoughtPolicy(scope,'P2');
  answer='凪「琥珀の箱を預かりました。」';
  const wrong=await take('wrong','出発しましょう。');
  await saves.withdrawReply(scope,wrong);
  answer='凪「はい。」';
  await take('old','紫水晶を預かりました。');
  const old=await store({evidenceId:'old',body:'紫水晶の旧版'});
  await store({replaces:old,body:'金貨を受け取った。',change:'correction'});
  await take('gone','黒い指輪を預かりました。');
  const gone=await store({evidenceId:'gone',body:'黒い指輪の記録'});
  await store({replaces:gone},'withdraw');
  await take('public','日没に白い橋で会う約束です。');
  for(let i=0;i<12;i++)await take('f'+i,'海'.repeat(440)+i);
  await input('end','次はどうしましょう。');
  const {request,budget}=gen.preview(scope);
  assert.ok(budget.batchOmitted>5);
  assert.match(request[0].content,/金貨[\s\S]*以前の会話の抜粋[\s\S]*白い橋/);
  assert.doesNotMatch(JSON.stringify(request),/銀砂糖|甘い粒|琥珀|紫水晶|黒い指輪/);
  assert.equal(saves.excerpt(scope,[[echo,follow,wrong,'old','gone']],450),'');
  const {sentMemo}=await import('../src/memory/fixed.ts');
  assert.equal(sentMemo(request),saves.memoSection(scope));
});
