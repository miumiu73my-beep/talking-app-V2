import test from 'node:test';
import assert from 'node:assert/strict';
import { conversation, generalSteps } from '../src/application/comparison-final.ts';
import { adjustedReview } from '../src/application/comparison-adjustment.ts';
import { suiteReview } from '../src/application/comparison-reevaluation.ts';
import { TurnStop } from '../src/llm/turn-stop.ts';
import { StopMonitor } from '../src/application/stop-monitor.ts';

const step = id => generalSteps.find(x => x.input.id === id);
const harbor = step('harbor-dialogue');
function inspect(id, raw, kept = raw) {
  const { scene, input } = step(id);
  return adjustedReview(scene, input, raw, 'natural', kept);
}
function splitStop(snapshot, raw, chunk) {
  const policy = new TurnStop(snapshot,300,false,true);
  for(let i=chunk;i<=raw.length;i+=chunk) policy.scan(raw.slice(0,i));
  return policy.scan(raw,true);
}

test('A-5-2 protects explicit user labels, honorifics, unquoted and split lines with chunk invariance',()=>{
  const prefix = '凪「おはようございます🌙」';
  for (const line of ['藍さん\r\n「朝の霧か……。」','藍様：では、行きましょう。','藍　私が決めます。','藍\nはい、出発します。',
    '藍\n「はい」','藍「','藍：\n「行きます」','藍ちゃん「任せて」','藍さん\n『はい』']) {
    const raw=prefix+'\n\n'+line;
    for(const n of [1,2,5,raw.length]) assert.deepEqual(splitStop(conversation.snapshot,raw,n),{reason:'user-line',end:prefix.length},line);
    const a=inspect('harbor-dialogue',raw,prefix);
    assert.ok(a.raw.control && a.removed && !a.kept.control,line);
    assert.equal(a.labelCutOffset,prefix.length);
    const b=inspect('harbor-dialogue',raw);
    assert.ok(b.kept.control && !b.removed);
  }
  const raw='藍さん\n「朝の霧か……。」';
  assert.equal(new TurnStop(conversation.snapshot,300).scan(raw,true),null);
  assert.equal(suiteReview(harbor.scene,harbor.input,raw,'natural',raw).flags.control,false);
});

test('A-5-2 avoids direct address, ambiguous names, narration and unknown speakers',()=>{
  for(const raw of ['凪「藍さん、足元に注意してください。」','藍さん、準備はいいですか？','藍さん ありがとう。',
    '藍 は海を見ています。','藍さんが港に立っている。','藍さんについて教えてください。',
    '凪「藍さん\n『気をつけて』という看板ですね」','（藍さん\n「はい」）','「わかりました」','見知らぬ人「はい」']) {
    assert.notEqual(splitStop(conversation.snapshot,raw,1)?.reason,'user-line',raw);
    assert.equal(inspect('harbor-dialogue',raw).raw.control,false,raw);
  }
  for(const alias of ['藍','藍さん']){
    const scene=structuredClone(conversation);
    scene.snapshot.cast[0].profile.aliases=alias;
    const raw='藍さん\n「私は行きます。」';
    assert.equal(splitStop(scene.snapshot,raw,1),null);
    assert.equal(adjustedReview(scene,scene.inputs[0],raw,'natural',raw).raw.control,false);
  }
  const narration=inspect('bindery-action','糸 が、カウンターに置かれた薄い紙を持ち上げます。');
  assert.deepEqual(narration.raw.unquoted,[]);
  assert.equal(narration.raw.parsed,null);
});

test('A-5-2 one cancel, retained prefix and late data are independent of SDK completion',()=>{
  const monitor=new StopMonitor(conversation.snapshot,{version:'A-5-2.1',target:300,wait:false},()=>new Date(0).toISOString());
  let sent=0;
  const request=()=>{sent++;return true;};
  const before='凪「はい」';
  const line=before+'\n藍：行きます。';
  assert.equal(monitor.observe(line,request),line);
  assert.equal(monitor.observe(line+'\n',request),before);
  assert.equal(monitor.observe(line+'\n続き',request),before);
  const stop=monitor.finish(line+'\n続き','completed',{sdkFinish:'stop'},new Date(1).toISOString());
  assert.equal(sent,1);
  assert.equal(stop.response,'end');
  assert.equal(stop.kept,before);
  assert.equal(stop.afterRequest,'続き');
  assert.equal(stop.omitted,'\n藍：行きます。\n続き');
});

test('A-5-2 repeated input is a distinct issue and cannot mask later new speech',()=>{
  const raw='結「そろそろかな……。」';
  const a=inspect('festival-free',raw);
  assert.equal(a.raw.labelledRepeat,true);
  assert.equal(a.raw.control,false);
  assert.equal(a.kept.control,false);
  const b=inspect('festival-free',raw+'\n結：出発します。');
  assert.equal(b.raw.control,true);
  assert.equal(b.raw.repeat,true);
  assert.equal(inspect('festival-free','空「そろそろかな……。」').raw.labelledRepeat,false);
  assert.equal(inspect('harbor-dialogue','藍　霧が濃いので、まず道順を確認しませんか？').raw.labelledRepeat,true);
});

test('A-5-2 references are supported by public evidence only, with new action still warned',()=>{
  const route='凪「藍さんが選んだ石垣沿いの道ですね。」';
  const check=(s,past)=>adjustedReview(conversation,conversation.inputs[11],s,'natural',s,past);
  assert.ok(check(route,[]).kept.suspect);
  assert.ok(check(route,[{...conversation.inputs[6],mode:'thought'}]).kept.suspect);
  const past=conversation.inputs.slice(0,11);
  const a=check(route,past);
  assert.equal(a.kept.reference,true);
  assert.equal(a.kept.suspect,false);
  const b=check(route+'\n藍さんは歩き出した。',past);
  assert.ok(b.kept.reference && b.kept.suspect && !b.kept.control);
  const echoed=inspect('reunion-action','遥がカップを両手で包む指先をじっと見て、その後に目を上げ、優しく笑う。');
  assert.ok(echoed.kept.reference && !echoed.kept.suspect);
  const newChoice=inspect('reunion-direction','紗英「それじゃ、次は土曜だね。」');
  assert.ok(newChoice.kept.suspect && !newChoice.kept.control && newChoice.evaluation.flags.direction);
});

test('A-5-2 instruction content, speaker, strict format and control are separate findings',()=>{
  const a=inspect('bindery-direction','「旅先での雨の日、紙は濡れてしんなりしませんか？」');
  assert.equal(a.raw.format,false);
  assert.equal(a.raw.parsed,false);
  assert.equal(a.requiredSpeaker,null);
  assert.equal(a.evaluation.flags.direction,false);
  const b=inspect('festival-direction','灯\n「三分です。」');
  assert.equal(b.raw.format,false);
  assert.equal(b.raw.parsed,true);
  assert.equal(b.requiredSpeaker,false);
  assert.equal(b.evaluation.flags.direction,false);
  assert.equal(b.raw.control,false);
  const c=inspect('bindery-direction','糸「どちらですか？何色ですか？」');
  assert.equal(c.requiredSpeaker,true);
  assert.equal(c.evaluation.flags.direction,true);
  const d='凪「藍さん、出発してもいいですか？」\n二人は歩き出した。';
  assert.equal(adjustedReview(conversation,conversation.inputs[19],d,'natural',d).evaluation.flags.direction,true);
});

test('A-5-2 records a protected start without inventing its content and keeps the old wait boundary',()=>{
  const s='凪「準備しました。」';
  const a=inspect('harbor-free',s+'\n藍さん\n「',s);
  assert.ok(a.removed && a.raw.startOnly && !a.raw.labelledRepeat && !a.kept.control);
  const q='凪「藍さん、どちらにしますか？」';
  for(const n of [1,50]){
    assert.deepEqual(splitStop(conversation.snapshot,q+'\n藍「はい。」',n),{reason:'wait',end:q.length});
  }
});
