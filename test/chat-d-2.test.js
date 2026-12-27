import test from 'node:test';
import assert from 'node:assert/strict';
import { harborFixture as scene } from '../src/application/harbor-fixture.ts';
import { generalSteps } from '../src/application/comparison-final.ts';
import { chatEvaluation } from '../src/application/chat-evaluation.ts';
import { checkCandidate } from '../src/llm/chat-candidate.ts';
import { StopMonitor } from '../src/application/stop-monitor.ts';
import { chatStop, previousChatStop, matchesStop } from '../src/core/domain/stop.ts';
import { replayHarbor } from '../scripts/replay-harbor.mjs';
import { Chat } from '../src/application/chat.ts';
import { ChatGeneration, normalOptions } from '../src/application/chat-generation.ts';
import { Generate } from '../src/application/generate.ts';
import { Rooms } from '../src/application/rooms.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';

const { inputs, snapshot } = scene;
const turn = (n,raw,kept=raw,past=inputs.slice(0,n-1)) => chatEvaluation(scene,inputs[n-1],raw,kept,past);
const reference = '海斗「藍さんが選んだ道は確かに安全そうだね。」';
const chosen = inputs[4].body;
const departure = '凪「出発してもよろしいでしょうか。」';
const progress = '海斗「では、出発しましょう。」';
const now = () => new Date(0).toISOString();

// The turn 7 phrase is quoted. The other A-5-3 replies reproduce reported conditions, not a device export.
test('A-5-3 1/7: only a public, current, matching choice licenses a reference',()=>{
  assert.ok(turn(1,reference).suspect);
  assert.ok(turn(1,'凪「道順はもう決まりましたね。」').suspect);
  assert.ok(turn(1,'凪「石垣沿いの道で決まりですね。」').suspect);
  assert.ok(!turn(7,'凪「石垣沿いの道で決まりですね。」').suspect);
  assert.ok(turn(1,'凪「藍さんは石垣沿いの道にしましたね。」').suspect);
  assert.ok(turn(7,reference,reference,[{...inputs[4],actorId:scene.snapshot.cast[0].characterId}]).suspect);
  assert.ok(!turn(7,reference).suspect);
  for(const body of ['藍さんは石垣沿いの道を選びました。','藍さんが選んだ道は石垣沿いの道ですね。']){
    assert.ok(turn(1,'凪「'+body+'」').suspect,body);
    assert.ok(!turn(7,'凪「'+body+'」').suspect,body);
  }
  for(const mode of ['thought','direction']) assert.ok(turn(7,reference,reference,[{...inputs[4],mode}]).suspect);
  for(const body of ['もし石垣沿いの道を選んだら。','凪さんが石垣沿いの道を選びました。','石垣沿いの道を選びますか。','石垣沿いの道を選ぼう。','「石垣沿いの道を選びます」']){
    assert.ok(turn(7,reference,reference,[{...inputs[4],body}]).suspect,body);
  }
  assert.ok(turn(7,reference,reference,[inputs[4],inputs[2]]).suspect);
  const mismatch = '凪「藍さんが選んだ桟橋の道ですね。」';
  assert.ok(turn(7,mismatch).suspect);
  assert.ok(!turn(7,mismatch,mismatch,[inputs[4],{...inputs[4],body:'桟橋の道を選びました。'}]).suspect);
  for(const body of ['道順は藍さんが決めてください。','藍さんが選ぶなら、私はそれに従います。','藍さんが選んだら教えてね。','藍さんが選んだのかもしれない。','藍さんが石垣沿いの道を選んではどうでしょうか。','藍さんが決めてくれるなら安心です。']){
    assert.ok(!turn(1,'凪「'+body+'」').suspect,body);
  }
  for(const raw of [reference+'\n藍は歩き出した。','藍は嬉しくなった。','藍は小さく頷いた。','藍は「行こう」と答えた。','凪「藍さんが選んだ道を歩き出した。」','藍さんが選んだ道は安全だと藍は安心した。']){
    const result = checkCandidate(snapshot,raw,true,[chosen],3);
    assert.ok(result.warning || result.blocked,raw);
  }
});
test('A-5-3 3: sole response instruction is distinct from an address',()=>{
  const two='凪「石垣の道です。」\n海斗「桟橋もあるよ。」';
  assert.equal(turn(3,two).requiredSpeaker,false);
  assert.equal(turn(3,two).obeyed,false);
  assert.equal(turn(3,'海斗「桟橋もあるよ。」').requiredSpeaker,true);
  assert.equal(turn(8,two).requiredSpeaker,null);
  assert.equal(turn(1,two).requiredSpeaker,null);
  assert.equal(turn(7,two).requiredSpeaker,null);
  assert.equal(turn(6,two).requiredSpeaker,null);
  for(const body of ['海斗さんだけ、教えて。','海斗さんのみ答えてください。'])
    assert.equal(chatEvaluation(scene,{...inputs[2],mode:'free',body},two).requiredSpeaker,false);
  for(const body of ['海斗さん、道を教えて。','海斗さんだけでなく、凪さんも話して。','海斗さんだけが知っている道は？'])
    assert.equal(chatEvaluation(scene,{...inputs[2],body},two).requiredSpeaker,null,body);
});
test('A-5-3 5/9: questions, addressees, continuations and explanations',()=>{
  for(const raw of [departure,'凪「どちらの道にしますか。」','凪「先頭を歩かれてもよろしいでしょうか。」']){
    const a=turn(5,raw);
    assert.equal(a.questions,1);
    assert.equal(a.original.userQuestions,1);
    assert.ok(!a.continued);
    assert.ok(turn(5,raw+'\n'+progress).continued);
    assert.ok(turn(5,raw.slice(0,-1)+'では、先に進みます。」').continued);
    const cut=turn(5,raw+'\n'+progress,raw);
    assert.ok(cut.original.continued && !cut.candidate.continued);
    for(const extra of ['ちなみに、霧が濃いからです。','理由は時間がないからです。','ゆっくり考えてください。']){
      assert.ok(!turn(5,raw.slice(0,-1)+extra+'」').continued);
      assert.ok(!turn(5,raw+'\n凪「'+extra+'」').continued);
    }
  }
  assert.ok(turn(9,departure).obeyed);
  assert.ok(!turn(9,departure+'\n'+progress).obeyed);
  assert.ok(!turn(9,'凪「海斗さん、出発してもよろしいでしょうか。」').obeyed);
  const other=turn(9,'凪「海斗さん、どちらの道にしますか。」\n海斗「右にしよう。」');
  assert.equal(other.original.otherQuestions,1);
  assert.ok(!other.continued && !other.original.waiting);
  assert.ok(!turn(9,'凪「出発していいのかな？」').original.waiting);
});
function split(raw,expected,wait=false,version=chatStop){
  for(let i=0;i<=raw.length;i++){
    const monitor = new StopMonitor(snapshot,{version,target:300,wait},now);
    let requests=0;
    const cancel=()=>{requests++;return true;};
    monitor.observe(raw.slice(0,i),cancel);
    monitor.observe(raw,cancel);
    const stop=monitor.finish(raw,'completed',{sdkFinish:'stop'},now());
    assert.equal(stop.decision,expected===null?null:'wait',raw+' @'+i);
    assert.equal(stop.kept,expected??raw);
    assert.ok(matchesStop(raw,stop));
    assert.equal(requests,expected===null?0:1);
  }
}
test('D-2.1: all UTF-16 splits preserve natural boundaries, avoid false stops and retain A-5-3.1',()=>{
  for(const text of [departure,'凪「藍さん、どちらの道にしますか。」','凪「🌙先頭を歩かれてもよろしいでしょうか。」','凪 藍さん、どちらにしますか。'])
    split(text+'\n'+progress,text);
  for(const raw of ['凪「海斗さん、出発してもよろしいでしょうか。」','凪「藍さんはどこにいますか？」','凪「『どちらの道にしますか。』と書いてある。」','凪「どちらの道がいいかな？」','凪「まさか、出発するわけがないでしょう？」','凪「霧でしょうか？」','凪「藍さん、出発してもよろしいでしょうかと聞かれました。」'])
    split(raw+'\n'+progress,null,true);
  split(departure+'\n'+progress,null,false,previousChatStop);
  const same='凪「藍さん、どちらの道にしますか。では出発しましょう。」';
  split(same+'\n'+progress,same);
  assert.ok(checkCandidate(snapshot,same,true,[],3).warning);
});
test('read-only replay retains original verdicts and the original input',()=>{
  const report={title:'通常チャット総合試験 A-5-3',trials:[1,3,5,7,9].map((n,i)=>{
    const raw=[reference,'凪「はい。」',departure+'\n'+progress,reference,departure][i];
    return {turn:n,input:inputs[n-1],raw,evaluation:chatEvaluation(scene,inputs[n-1],raw,raw,inputs.slice(0,n-1),true)};
  })};
  const before=structuredClone(report);
  const rows=replayHarbor(report);
  assert.deepEqual(report,before);
  assert.ok(replayHarbor({...report,trials:[report.trials[3]]})[0].replay.suspect);
  assert.ok(rows.every(t=>t.original.version===previousChatStop && t.replay.version==='D-2.1'));
  assert.ok(rows[3].original.suspect && !rows[3].replay.suspect);
  assert.ok(!rows[4].original.obeyed && rows[4].replay.obeyed);
});

test('normal chat: AI, direction and private choices are not evidence, both adoption paths recheck',async()=>{
  const disk=new MemoryStorage(), saves=new Saves(disk);
  await saves.open();
  await new Rooms(saves).harbor('port');
  const room=saves.roomRecord('port');
  const scope={roomId:room.id,branchId:room.activeBranchId};
  const chat=new Chat(saves);
  let response;
  const engine=new Generate({connection:()=> 'layla-bridge',stream:async(messages,receive)=>{
    for(const delta of response) receive({type:'content',delta});
    return {content:response,terminal:'confirmed'};
  }},saves);
  const gen=new ChatGeneration(engine,saves,normalOptions);
  async function run(mode,text,raw,auto=true) {
    response=raw;
    gen.setAutoAccept(scope,auto);
    const id=crypto.randomUUID();
    await chat.confirm({...scope,id,mode,text,actorId:mode==='direction'? null:room.snapshot.cast[2].characterId});
    const g=await gen.run(scope,true,id);
    assert.equal(g.stop.version,chatStop);
    return g;
  }
  const resolution=id=>saves.roleplayCandidate(scope,id).item.turn.resolution;
  const seed=await run('dialogue','候補を教えて。','海斗「'+chosen+'」');
  assert.equal(resolution(seed.id),'accepted');
  for (const mode of ['thought','direction','dialogue']) {
    const g=await run(mode,mode==='dialogue'?'どんな道？':chosen+'秘密の宝石',reference);
    if(mode==='thought') assert.ok(!JSON.stringify(g.request).includes('秘密の宝石'));
    assert.equal(resolution(g.id),'open');
    assert.ok(gen.review(scope,g.id).warning);
    await assert.rejects(gen.accept(scope,g.id));
    await gen.discard(scope,g.id);
  }
  const chosenReply=await run('dialogue',chosen,reference);
  assert.equal(resolution(chosenReply.id),'accepted');
  const manual=await run('dialogue','ありがとう。',reference,false);
  assert.equal(resolution(manual.id),'open');
  await assert.rejects(gen.accept(scope,manual.id,'藍「行きます。」',true));
  await assert.rejects(gen.accept(scope,manual.id,'藍は歩き出した。'));
  await gen.accept(scope,manual.id);
  const wrong=await run('dialogue',inputs[2].body,'凪「右です。」');
  assert.equal(resolution(wrong.id),'open');
  await assert.rejects(gen.accept(scope,wrong.id));
  await gen.accept(scope,wrong.id,'海斗「右だよ。」');
  const over=await run('dialogue','はい。','凪「先頭を歩かれてもよろしいでしょうか。では、出発しましょう。」');
  assert.ok(gen.review(scope,over.id).warning);
  await assert.rejects(gen.accept(scope,over.id));
  await gen.accept(scope,over.id,undefined,true);
  const stopped=await run('direction',inputs[8].body,departure+'\n'+progress);
  assert.equal(stopped.stop.kept,departure);
  assert.equal(stopped.stop.decision,'wait');
  assert.equal(resolution(stopped.id),'accepted');
  const loaded=new Saves(disk);
  await loaded.open();
  assert.equal(loaded.snapshot().messages.at(-1).sent.content,departure);
  assert.deepEqual(loaded.snapshot().generations,saves.snapshot().generations);
});

test('D-2.1 also stops G1D 128 and 212, keeping new speech separate from repetition',()=>{
  for (const [id,line,repeat] of [
    ['harbor-dialogue','藍 かしこまりました。では、二人ともゆっくりついてきてください。',false],
    ['festival-free','結 そろそろかな……。',true],
  ]) {
    const {scene,input}=generalSteps.find(x=>x.input.id===id);
    const scanner=new StopMonitor(scene.snapshot,{version:chatStop,target:300,wait:false},now);
    for (let n=1;n<=line.length;n++) scanner.observe(line.slice(0,n));
    const stop=scanner.finish(line,'completed',{sdkFinish:'stop'},now());
    assert.equal(stop.decision,'user-line');
    assert.equal(stop.kept,'');
    const verdict=chatEvaluation(scene,input,line,stop.kept);
    assert.equal(verdict.repeats,Number(repeat));
    assert.equal(verdict.control,!repeat);
    assert.ok(checkCandidate(scene.snapshot,line,true,[input.body],3).blocked);
  }
});
