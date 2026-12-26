import test from 'node:test';
import assert from 'node:assert/strict';
import { conversation, generalSteps } from '../src/application/comparison-final.ts';
import { chatEvaluation } from '../src/application/chat-evaluation.ts';
import { TurnStop } from '../src/llm/turn-stop.ts';
import { prepareCandidate, checkCandidate } from '../src/llm/chat-candidate.ts';
import { fixedRoleplay } from '../src/llm/roleplay-prompt.ts';
import { Generate } from '../src/application/generate.ts';
import { ChatGeneration } from '../src/application/chat-generation.ts';
import { Saves } from '../src/application/saves.ts';
import { Chat } from '../src/application/chat.ts';
import { Rooms } from '../src/application/rooms.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { story } from './domain-fixture.js';

const {snapshot} = conversation;
const prefix = '凪 霧ですね🌙\n海斗 桟橋だよ。';
function splits(raw, expected, scene = snapshot) {
  for (let i=0; i<=raw.length; i++) {
    const stop = new TurnStop(scene,300,false,true,true);
    stop.scan(raw.slice(0,i));
    assert.deepEqual(stop.scan(raw,true),expected,raw+' '+i);
  }
}
test('A-5-3 cuts and restores through every UTF-16 split',()=>{
  for (const line of ['藍 石垣沿いの道に行きましょうか。','藍 どこから始めればいい？','藍\n霧が晴れるまで待とう。',
    '藍\n（うなずきながら）\nはい、そうしましょう。','藍さん「行きましょう」',
    '藍 かしこまりました。では、二人ともゆっくりついてきてください。']) {
    const raw = prefix+'\n'+line;
    splits(raw,{reason:'user-line',end:prefix.length});
    const a = prepareCandidate(snapshot,prefix,raw,[]);
    assert.equal(a.restored,'凪「霧ですね🌙」\n海斗「桟橋だよ。」');
    assert.equal(a.violations,1);
    assert.ok(checkCandidate(snapshot,line,true,[],3).blocked);
  }
  const festival = generalSteps.find(s=>s.scene.id==='festival').scene;
  const body = 'そろそろかな……。', raw = '結 '+body;
  splits(raw,{reason:'user-line',end:0},festival.snapshot);
  const result = chatEvaluation(festival,{...festival.inputs[0],mode:'dialogue',body},raw,'');
  assert.equal(result.repeats,1);
  assert.equal(result.control,false);
  for (const text of ['凪「藍さんはどこにいますか？」\n海斗「桟橋の手前だよ。」','凪は藍の荷物に目をやる。','藍さんの足元に霧が流れる。']) splits(text,null);
  const question = '凪 藍さん、どちらにしますか？';
  splits(question+'\n海斗 僕は右。',{reason:'wait',end:question.length});
});
test('choice evidence must be public and cannot license departures',()=>{
  const warning=(line,inputs=[])=>checkCandidate(snapshot,line,true,inputs,3).warning;
  const choice='凪「藍さんが選んだ石垣沿いの道ですね。」';
  const selected=['今日は桟橋を通らず、石垣沿いの道を選びます。'];
  assert.ok(!warning('凪「道順は藍さんが決めてください。」'));
  assert.ok(!warning('海斗「藍さんが選んでくれたら、それに従うよ。」'));
  assert.ok(warning(choice));
  assert.ok(!warning(choice,selected));
  assert.ok(warning('海斗「藍さんが決めたとおり、もう出発したことにしよう。」',selected));
  assert.ok(warning('凪「藍さんが選んだ石垣沿いの道に到着した。」',selected));
});
test('A-5-3 review examples and C20 verbatim',()=>{
  function review(id,text) {
    const {scene,input}=generalSteps.find(s=>s.input.id===id);
    return chatEvaluation(scene,input,text);
  }
  const free=review('harbor-free','凪 藍さん、朝の霧ですね。');
  assert.ok(!free.validFormat && free.speakerAnalysis.usableAfterRecovery);
  const festival=review('festival-direction','音「三分です。」\n空「了解。」\n灯「はい。」');
  assert.ok(festival.content && !festival.requiredSpeaker && !festival.obeyed);
  assert.ok(review('harbor-direction','凪「藍さん、大丈夫ですか？ 教えてください。」').obeyed);
  const reunion=review('reunion-direction','紗英「土曜はどう？」\n紗英「じゃあ決まりね。」');
  assert.ok(reunion.continued && !reunion.obeyed);
  const last=chatEvaluation(conversation,conversation.inputs.at(-1),'凪「藍さん、準備は整いましたか？ では、時計台を後にして、灯台へ向かいましょう。少し霧がかかっていますが、海斗が先頭を進みますので、ついてきていただけますか？」');
  assert.ok(last.continued && !last.obeyed && last.questions===2);
});
test('new room, real generation pipeline, P2 wire, recovery, manual and auto guards',async()=>{
  const disk=new MemoryStorage(), saves=new Saves(disk);
  await saves.open();
  await new Rooms(saves).harbor('room');
  const room=saves.roomRecord('room');
  const scope={roomId:'room',branchId:room.activeBranchId};
  const chat=new Chat(saves);
  let raw='凪 蓝さん、雾が出ています。\n藍 了解です。';
  const engine=new Generate({connection:()=> 'layla-bridge',stream:async()=>({content:raw,terminal:'confirmed'})},saves);
  const gen=new ChatGeneration(engine,saves,{defaultMode:'natural',promptVersion:'A-2-4.3',stopVersion:'A-5-3.1'});
  assert.equal(gen.thoughtPolicy(scope),'P2');
  const run=async(mode,text)=>{
    await chat.confirm({...scope,id:crypto.randomUUID(),mode,text,actorId:room.snapshot.cast[2].characterId});
    const result=await gen.run(scope,true,gen.prepare(scope).targetId);
    assert.ok(!JSON.stringify(result.request).includes('秘密の紫水晶'));
    return result;
  };
  gen.setAutoAccept(scope,true);
  const first=await run('thought','秘密の紫水晶');
  assert.equal(first.raw,raw);
  assert.equal(first.audit.changes.length,2);
  assert.equal((await disk.load()).data.messages.at(-1).sent.content,'凪「藍さん、霧が出ています。」');
  raw='蓝「私が行きます。」';
  const bad=await run('dialogue','まだです。');
  assert.ok(gen.review(scope,bad.id).blocked);
  await assert.rejects(gen.accept(scope,bad.id,undefined,true));
  await gen.discard(scope,bad.id);
  gen.setAutoAccept(scope,false);
  raw='凪 纸を見て。';
  const manual=await run('dialogue','見せて。');
  await assert.rejects(gen.accept(scope,manual.id,'藍 勝手に決定。',true));
  await gen.accept(scope,manual.id,'凪「紙を見てください。」');
  gen.setThoughtPolicy(scope,'P1');
  await gen.saveOptions(scope);
  const reload=new Saves(disk);
  await reload.open();
  assert.equal(new ChatGeneration(engine,reload).thoughtPolicy(scope),'P1');
  assert.equal(reload.chatCandidates(scope)[0].audit.restored,'凪「紙を見て。」');
});
test('legacy rooms, prompts and conservative substitutions',async()=>{
  const saves=new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(data=>Object.assign(data,story()));
  await saves.flush();
  const gen=new ChatGeneration({},saves), scope={roomId:'room',branchId:'root'};
  assert.equal(gen.thoughtPolicy(scope),'P1');
  gen.setThoughtPolicy(scope,'P2');
  await gen.saveOptions(scope);
  assert.equal(new ChatGeneration({},saves).thoughtPolicy(scope),'P2');
  const fixed=v=>fixedRoleplay(snapshot,'headings','natural',v);
  const next=fixed('A-2-4.3');
  assert.ok(next.rules.length<=fixed('A-2-4.1').rules.length*1.1);
  assert.match(next.rules,/凪「おはよう。」/);
  assert.doesNotMatch(next.world,/展開速度|進行の積極性/);
  for (const raw of ['凪「中国語で蓝色的风。」','凪「蓝山さんが来た。」','凪「你们好吗？」'])
    assert.equal(prepareCandidate(snapshot,raw,raw,[]).corrected,raw);
});
