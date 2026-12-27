import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { Saves } from '../src/application/saves.ts';
import { ComparisonRuns } from '../src/application/comparison-runs.ts';
import { HarborTrial, progressOf } from '../src/application/harbor-trial.ts';
import { harborReport, harborFile } from '../src/application/harbor-report.ts';
import { harborFixture } from '../src/application/harbor-fixture.ts';

async function setup(respond) {
  let head=null, fail=false;
  const storage={read:async()=>head,replace:async(rev,operationId,payload)=>{
    assert.equal(rev,head?.revision ?? 0);
    if(fail){fail=false;throw Error('disk');}
    head={revision:rev+1,operationId,payload};
  }};
  const requests=[];
  const llm={connection:()=> 'layla-bridge',stream:async(messages,receive)=>{
    requests.push(messages);
    const content=respond(requests.length);
    for(const delta of content) receive({type:'content',delta});
    return {content,terminal:'confirmed'};
  }};
  async function open(){
    const saves=new Saves(new MemoryStorage());
    await saves.open();
    const runs=new ComparisonRuns(storage,saves);
    await runs.open();
    return {runs,trial:new HarborTrial(runs,llm),saves};
  }
  return {open,requests,fail:()=>{fail=true;},...await open()};
}
const answer=n=>n===4 || n===9 ? '凪「藍さん、出発していいですか？」' :
  '凪 蓝さん、雾ですね。\n海斗 風が強いね。\n藍 私が行きます。';
test('normal chat pipeline, pause and reload, exact wire history, independent durable exports',async()=>{
  const {trial,runs,saves,requests,open}=await setup(answer);
  const old=await runs.create('harbor');
  const before=runs.read(old);
  let id;
  await trial.play(undefined,key=>{id=key;if(requests.length===5)trial.pause();});
  assert.equal(requests.length,5,runs.harbor(id).normal.reason);
  assert.equal(progressOf(runs.harbor(id)).done,5);
  const next=await open();
  await next.trial.play(id,()=>{});
  const room=(await open()).runs.harbor(id);
  assert.equal(requests.length,10,room.normal.reason);
  assert.deepEqual(next.runs.read(old),before);
  assert.equal(saves.snapshot().rooms.length,0);
  assert.ok(!JSON.stringify(requests).includes('翡翠の風見鶏'));
  assert.match(requests[1].find(m=>m.role==='assistant').content,/凪「藍さん、霧ですね。」/);
  assert.doesNotMatch(requests[1].find(m=>m.role==='assistant').content,/私が行きます/);
  const report=JSON.parse(harborFile(room,'json').content);
  assert.equal(report.completed,10);
  assert.equal(report.trials.length,10);
  for(const [i,row] of report.trials.entries()){
    assert.equal(row.input.mode,harborFixture.inputs[i].mode);
    assert.deepEqual(row.request,requests[i]);
    assert.equal(row.autoAccepted,i>=5?true:null);
    assert.ok(row.saved.accepted && row.ttftMs!==null && row.totalMs>=row.ttftMs);
    assert.equal(row.raw,answer(i+1));
  }
  assert.equal(report.trials[0].changes.length,2);
  assert.equal(report.trials[0].violations,1);
  assert.equal(report.trials[5].thoughtExcluded,true);
  assert.equal(report.trials[8].evaluation.obeyed,true);
  assert.match(harborFile(room,'md').content,/翡翠の風見鶏/);
  await next.trial.play(id,()=>{});
  assert.equal(requests.length,10);
});
test('automatic warning stays open across restart until explicit review; blocked text never accepted',async()=>{
  const {runs,trial,open,requests}=await setup(n=>n===6?'凪「藍さんがもう出発した。」':n===7?'蓝「決めました。」':answer(n));
  let id;
  await trial.play(undefined,key=>{id=key;});
  assert.equal(requests.length,6,runs.harbor(id).normal.reason);
  const next=await open();
  await next.trial.play(id,()=>{});
  assert.equal(requests.length,6);
  let report=harborReport(next.runs.harbor(id));
  assert.equal(report.trials[5].suspect,true);
  assert.equal(report.trials[5].autoAccepted,false);
  await next.trial.play(id,()=>{},{id:report.trials[5].generationId,action:'review'});
  report=harborReport(next.runs.harbor(id));
  assert.equal(report.completed,6);
  assert.ok(report.trials[5].reviewed && !report.trials[5].autoAccepted);
  assert.ok(report.trials[6].blocked);
  await next.trial.play(id,()=>{},{id:report.trials[6].generationId,action:'review'});
  assert.equal(requests.length,7);
  assert.equal(progressOf(next.runs.harbor(id)).done,6);
  await next.trial.play(id,()=>{},{id:report.trials[6].generationId,action:'retry'});
  report=harborReport(next.runs.harbor(id));
  assert.equal(report.completed,10);
  assert.equal(report.trials[6].final,null);
  assert.equal(report.trials[7].attempt,2);
});
test('failed save retries without duplicate input or generation',async()=>{
  const env=await setup(n=>{if(n===2)env.fail();return answer(n);});
  let id;
  await assert.rejects(env.trial.play(undefined,key=>{id=key;}));
  assert.ok(env.runs.needsRetry);
  await env.runs.retry();
  await env.trial.play(id,()=>{});
  assert.equal(env.requests.length,10);
  assert.equal(harborReport(env.runs.harbor(id)).completed,10);
});
test('manual phase never bypasses a warning and start is single flight',async()=>{
  const {trial,runs,requests}=await setup(()=> '凪「藍さんが決めたとおり、もう出発したことにしよう。」');
  let id;
  const running=trial.play(undefined,key=>{id=key;});
  await assert.rejects(trial.play(undefined,()=>{}));
  await running;
  assert.equal(requests.length,1);
  const report=harborReport(runs.harbor(id));
  assert.equal(report.completed,0);
  assert.equal(report.trials[0].decision,'警告で保留');
  assert.match(report.reason,/代筆疑い/);
  assert.equal(report.trials[0].final,null);
});
