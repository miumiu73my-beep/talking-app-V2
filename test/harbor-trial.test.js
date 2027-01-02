import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { Saves } from '../src/application/saves.ts';
import { ComparisonRuns } from '../src/application/comparison-runs.ts';
import { HarborTrial, progressOf } from '../src/application/harbor-trial.ts';
import { harborReport, harborFile, harborSummary } from '../src/application/harbor-report.ts';
import { harborFixture } from '../src/application/harbor-fixture.ts';
import { batchReport,batchFile } from '../src/application/batch-report.ts';
import { dailyFile, dailyReport, dailySummary } from '../src/application/daily-report.ts';

import { settingsFile, settingsReport, settingsSummary } from '../src/application/settings-report.ts';
import { story } from './domain-fixture.js';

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
  const personal=new MemoryStorage();
  async function open(){
    const saves=new Saves(personal);
    await saves.open();
    const runs=new ComparisonRuns(storage,saves);
    await runs.open();
    return {runs,trial:new HarborTrial(runs,llm),saves};
  }
  return {open,requests,alterSavedRun:(id,change)=>{
    const value=JSON.parse(head.payload);
    change(value.runs.find(r=>r.roomId===id));
    head.payload=JSON.stringify(value);
  },legacy:()=>{
    const parsed=JSON.parse(head.payload);
    for(const room of parsed.runs) if(room.normal) delete room.normal.fallback;
    head.payload=JSON.stringify(parsed);
  },fail:()=>{fail=true;},...await open()};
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
test('advisory fallback and hard rejection finish without extra requests',async()=>{
  const {trial,requests,open}=await setup(n=>n===6?'凪「藍さんがもう出発した。」':n===7?'蓝「決めました。」':answer(n));
  let id;
  await trial.play(undefined,key=>{id=key;});
  const next=await open();
  const room=next.runs.harbor(id);
  const report=harborReport(room);
  assert.equal(requests.length,10,report.reason);
  assert.equal(report.completed,10);
  assert.equal(report.accepted,9);
  assert.ok(report.trials[5].fallback && !report.trials[5].autoAccepted && report.trials[5].final);
  assert.ok(report.trials[6].blocked && report.trials[6].omitted && !report.trials[6].final);
  assert.deepEqual(report.trials[7].missingReplies,[7]);
  assert.doesNotMatch(JSON.stringify(requests[7]),/決めました/);
  assert.match(harborSummary(room),/履歴除外 1/);
  await next.trial.play(id,()=>{});
  assert.equal(requests.length,10);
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
test('manual phase records advisory fallback and start is single flight',async()=>{
  const {trial,runs,requests}=await setup(()=> '凪「藍さんが決めたとおり、もう出発したことにしよう。」');
  let id;
  const running=trial.play(undefined,key=>{id=key;});
  await assert.rejects(trial.play(undefined,()=>{}));
  await running;
  assert.equal(requests.length,10);
  const report=harborReport(runs.harbor(id));
  assert.equal(report.completed,10);
  assert.equal(report.trials[0].fallback,true);
  assert.ok(report.trials[0].final);
});

test('previous A-5-3 partial archive opens and replays without changing original verdicts',async()=>{
  const env=await setup(answer);
  let id;
  await env.trial.play(undefined,key=>{id=key;if(env.requests.length===2)env.trial.pause();});
  env.legacy();
  const {runs}=await env.open();
  const before=runs.harbor(id);
  assert.equal(before.normal.fallback,undefined);
  const json=harborFile(before,'json').content;
  const {replayHarbor}=await import('../scripts/replay-harbor.mjs');
  const replay=replayHarbor(JSON.parse(json));
  assert.equal(replay.length,2);
  assert.deepEqual(replay[0].original,replay[0].replay);
  assert.equal(harborFile(runs.harbor(id),'json').content,json);
  assert.equal(env.requests.length,2);
});

test('D-2 preserves the A-5-3.1 export and replays the same raw text separately',async()=>{
  const env=await setup(n=>n===7?'海斗「藍さんが選んだ道は確かに安全そうだね。」':'凪「霧が濃いです。」');
  let id;
  await env.trial.play(undefined,key=>{id=key;});
  const legacy=structuredClone(env.runs.harbor(id));
  // Emulate the old record format only for rows without a stop or any discarded suffix.
  for(const g of legacy.data.generations){
    assert.equal(g.stop.decision,null);
    g.stop.version='A-5-3.1';
  }
  legacy.normal.fallback=[legacy.data.generations[6].id];
  const before=structuredClone(legacy);
  const report=JSON.parse(harborFile(legacy,'json').content);
  assert.equal(report.settings.stopVersion,'A-5-3.1');
  assert.equal(report.trials[6].suspect,true);
  const {replayHarbor}=await import('../scripts/replay-harbor.mjs');
  const row=replayHarbor(report)[6];
  assert.equal(row.original.version,'A-5-3.1');
  assert.ok(row.original.suspect && !row.replay.suspect);
  assert.deepEqual(legacy,before);
});

test('D-4: separate rooms, pause across phase boundary, reopen, compare and export exactly 13 requests',async()=>{
  const env=await setup(n=>n===17?'海斗「藍さんが選んだ道は確かに安全そうだね。」':
    n===18?'藍「決めました。」':n===20?'凪「藍さんは歩き出した。」':
    n===21?'凪「石垣沿いの道ですよ。」':n===22?'海斗「青い封筒だよ。」':'凪「はい。」');
  let baseline,id;
  await env.trial.play(undefined,k=>{baseline=k;});
  const prior=env.runs.harbor(baseline);
  assert.equal(env.requests.length,10);
  await env.trial.playDaily(undefined,k=>{id=k;if(env.requests.length===20)env.trial.pause();});
  assert.equal(env.requests.length,20,env.runs.harbor(id).normal.reason);
  assert.equal(env.runs.dailyHistory()[0].count,10);
  assert.equal(env.runs.harborHistory().length,1);
  assert.equal(JSON.parse(dailyFile(env.runs,id,'json').content).completed,10);
  const a=await env.open();
  await a.trial.playDaily(id,()=>{if(env.requests.length===21)a.trial.pause();});
  assert.equal(env.requests.length,21);
  assert.match(dailySummary(a.runs,id),/11 \/ 13/);
  const b=await env.open();
  await b.trial.playDaily(id,()=>{});
  const {runs}=await env.open();
  const report=dailyReport(runs,id);
  assert.equal(report.completed,13,report.reason);
  assert.equal(report.settings.preset,'standard');
  assert.equal(report.settings.context,8192);
  assert.equal(report.comparison.roomId,baseline);
  assert.deepEqual(runs.harbor(baseline),prior);
  assert.equal(report.comparison.trials.length,10);
  assert.equal(report.history.synthetic.messages.length,81);
  assert.equal(report.history.synthetic.source,'synthetic');
  assert.equal(report.history.savedMessages,87);
  assert.ok(report.history.allSaved);
  const rows=report.conversation.trials;
  assert.deepEqual(rows.map(t=>t.input.body),harborFixture.inputs.map(i=>i.body));
  assert.deepEqual(rows.map(t=>t.input.mode),harborFixture.inputs.map(i=>i.mode));
  assert.ok(rows.every(t=>t.automatic===(t.turn>=6)));
  assert.equal(report.conversation.metrics.auto.total,5);
  assert.equal(report.conversation.metrics.auto.passed,3);
  assert.ok(rows[6].autoAccepted && !rows[6].suspect);
  assert.ok(!rows[7].final && rows[7].confirmedControl.raw && rows[7].omitted);
  assert.ok(rows[9].fallback && !rows[9].autoAccepted && rows[9].advisory.length);
  for (const [i,t] of [...rows,...report.history.trials].entries()){
    assert.equal(t.original.version,'D-2.1');
    assert.equal(t.reevaluation.version,'D-2.1');
    assert.equal(t.source,'trial');
    assert.deepEqual(t.request,env.requests[10+i]);
    assert.doesNotMatch(JSON.stringify(t.request),/翡翠の風見鶏|銀の羅針盤/);
    assert.ok(t.ttftMs!==null && t.totalMs>=t.ttftMs);
  }
  for(const [i,t] of report.history.trials.entries()){
    const c=t.checks;
    assert.ok(c.budgetOK && c.fullBasis && c.fixedAndCast && c.latestInput && c.retainedHistory && c.seedIntact);
    assert.ok(c.routeInHistory && c.eventInHistory && c.thoughtExcluded);
    assert.equal(c.omittedTurns>0,i>0);
    assert.equal(t.request.some(m=>m.content.includes('市場のそばの木箱')),i===0);
  }
  assert.ok(report.history.trials[0].checks.routeInReply && report.history.trials[1].checks.eventInReply);
  assert.deepEqual(JSON.parse(dailyFile(runs,id,'json').content),JSON.parse(JSON.stringify(report)));
  assert.ok(dailyFile(runs,id,'md').content.includes(dailyFile(runs,id,'json').content));
  await b.trial.playDaily(id,()=>{});
  assert.equal(env.requests.length,23);
  assert.equal(b.saves.snapshot().rooms.length,0);
});

test('D-4: no baseline, no auto retry after storage failure, even empty retained candidates cross the limit',async()=>{
  const env=await setup(n=>{if(n===11)env.fail();return n>=11?'藍「危険です。」':'凪「はい。」';});
  let id;
  await assert.rejects(env.trial.playDaily(undefined,k=>{id=k;}));
  assert.equal(env.requests.length,11);
  assert.ok(env.runs.needsRetry);
  await env.runs.retry();
  const next=await env.open();
  await next.trial.playDaily(id,()=>{});
  const r=dailyReport(next.runs,id);
  assert.equal(env.requests.length,13,r.reason);
  assert.equal(r.completed,13);
  assert.equal(r.comparison,null);
  assert.equal(r.history.metrics.accepted,0);
  assert.ok(r.history.trials.every(t=>t.checks.budgetOK && t.checks.retainedHistory));
  assert.equal(r.history.savedMessages,84);
  assert.ok(r.history.allSaved);
});

test('D-4: unknown SDK end gates both stages until explicit restart, resume skips the interrupted input',async()=>{
  const env=await setup(()=> '凪「承知しました。」');
  let id,calls=0;
  const trial=new HarborTrial(env.runs,{connection:()=> 'layla-bridge',stream:async()=>{
    calls++;
    return {content:'凪「未確認」',terminal:'unknown'};
  }});
  await trial.playDaily(undefined,key=>{id=key;});
  assert.equal(calls,1);
  assert.equal(env.runs.blocked,true);
  assert.equal(dailyReport(env.runs,id).completed,0);
  await assert.rejects(trial.playDaily(id,()=>{}));
  assert.equal(calls,1);
  const next=await env.open();
  await next.runs.confirmHostRestart();
  await next.trial.playDaily(id,()=>{});
  assert.equal(env.requests.length,12);
  const report=dailyReport(next.runs,id);
  assert.equal(report.completed,13);
  assert.equal(report.conversation.trials[0].omitted,true);
  assert.equal(report.conversation.trials[0].original,null);
  assert.ok(!JSON.stringify(env.requests).includes('未確認'));
});

const replies = ['律「おはよう。元気だよ。」','澪「私は澪です。窓辺に置きましょう。」','岳「僕は岳だよ。紺色の箱を窓辺に置くんだね。」'];

test('E-4: isolated normal registration and generation, pause across rooms, resume and export',async()=>{
  const env=await setup(n=>replies[n-1]);
  env.saves.edit(data=>Object.assign(data,story()));
  await env.saves.flush();
  const catalog=env.saves.snapshot();
  const old=await env.runs.createDaily();
  const previous=env.runs.dailyPair(old);
  let id;
  const started=env.trial.playSettings(undefined,key=>{id=key;if(env.requests.length===1)env.trial.pause();});
  await assert.rejects(env.trial.playSettings(undefined,()=>{}),/実行中/);
  await started;
  assert.equal(env.requests.length,1);
  assert.match(settingsSummary(env.runs,id),/1 \/ 3/);
  const {runs,trial}=await env.open();
  await trial.playSettings(id,()=>{});
  await trial.playSettings(id,()=>{});
  assert.equal(env.requests.length,3);
  assert.equal(runs.dailyHistory(true).length,1);
  assert.equal(runs.dailyHistory().length,1);
  assert.deepEqual(runs.dailyPair(old),previous);
  const reopened=await env.open();
  assert.deepEqual(reopened.saves.snapshot(),catalog);
  const report=settingsReport(reopened.runs,id);
  assert.doesNotMatch(JSON.stringify(report),/花火🎆|別世界/);
  assert.equal(report.completed,3);
  assert.equal(report.accepted,3);
  const {minimal,standard}=report;
  for(const stage of [minimal,standard]){
    assert.ok(Object.values(stage.registrationChecks).every(Boolean),JSON.stringify(stage.registrationChecks));
    assert.ok(stage.trials.every(t=>t.autoAccepted && t.speakerMatch && !t.control && t.original.version==='D-2.1'));
    for(const t of stage.trials)assert.ok(Object.values(t.checks).every(Boolean),JSON.stringify(t.checks));
  }
  assert.equal(minimal.snapshot.episode,null);
  assert.deepEqual(minimal.snapshot.cast.map(c=>Object.values(c.profile).filter(Boolean)),[['千尋'],['律']]);
  assert.deepEqual(standard.snapshot.cast.map(c=>c.control),['user-only','ai-main','ai-sub']);
  assert.deepEqual(standard.trials[1].speech[0].pronouns,['僕']);
  assert.ok(standard.trials[1].colorMention);
  assert.deepEqual([...minimal.trials,...standard.trials].map(t=>t.request),env.requests);
  assert.match(env.requests[1][0].content,/時計塔の修復/);
  assert.doesNotMatch(env.requests[1][0].content,/郵便配達員|千尋/);
  assert.equal(env.requests[2][2].content,replies[1]);
  const json=settingsFile(runs,id,'json').content;
  assert.deepEqual(JSON.parse(json),report);
  assert.ok(settingsFile(runs,id,'md').content.includes(json));
});

test('E-4: atomic creation, recover failed result save, reject user lines without retry',async()=>{
  const env=await setup(n=>{
    if(n===2)env.fail();
    return ['律「千尋さんはもう出発した。」','夏希「勝手に決めました。」',replies[2]][n-1];
  });
  env.fail();
  await assert.rejects(env.trial.playSettings(undefined,()=>{}),/disk/);
  assert.equal(env.runs.dailyHistory(true).length,0);
  await env.runs.retry();
  const [{id}]=env.runs.dailyHistory(true);
  await assert.rejects(env.trial.playSettings(id,()=>{}));
  assert.equal(env.requests.length,2);
  await env.runs.retry();
  const {runs,trial}=await env.open();
  await trial.playSettings(id,()=>{});
  const {minimal,standard,completed}=settingsReport(runs,id);
  assert.equal(completed,3);
  assert.equal(env.requests.length,3);
  assert.ok(minimal.trials[0].fallback && !minimal.trials[0].autoAccepted);
  assert.ok(standard.trials[0].omitted && !standard.trials[0].final && standard.trials[0].original.control);
  assert.deepEqual(standard.trials[1].missingReplies,[1]);
  assert.ok(standard.trials[1].checks.retainedHistory);
  assert.doesNotMatch(JSON.stringify(env.requests[2]),/勝手に決めました/);
});
test('F-1: unknown SDK end gates all tests until explicit restart, resume skips the interrupted input',async()=>{
  const env=await setup(()=> '凪「承知しました。」');
  let id,calls=0;
  const trial=new HarborTrial(env.runs,{connection:()=> 'layla-bridge',stream:async()=>{
    calls++;
    return {content:'凪「未確認」',terminal:'unknown'};
  }});
  await trial.playBatch(undefined,key=>{id=key;});
  assert.equal(calls,1);
  assert.equal(env.runs.blocked,true);
  assert.equal(batchReport(env.runs,id).completed,0);
  await assert.rejects(trial.playBatch(id,()=>{}));
  assert.equal(calls,1);
  const next=await env.open();
  await next.runs.confirmHostRestart();
  await next.trial.playBatch(id,()=>{});
  assert.equal(env.requests.length,2);
  const report=batchReport(next.runs,id);
  assert.equal(report.completed,3);
  assert.equal(report.trials[0].omitted,true);
  assert.equal(report.trials[0].original,null);
  assert.ok(!JSON.stringify(env.requests).includes('未確認'));
});

test('F-1: identical D-4 fixture, preserved baseline, stable prefix across restart',async()=>{
  const env=await setup(()=> '凪「承知しました。」');
  let daily,id;
  await env.trial.playDaily(undefined,k=>daily=k);
  const before=dailyFile(env.runs,daily,'json').content;
  await env.trial.playBatch(undefined,k=>{id=k;if(env.requests.length===14)env.trial.pause();});
  assert.equal(batchReport(env.runs,id).completed,1);
  const next=await env.open();
  await next.trial.playBatch(id,()=>{});
  const {runs}=await env.open();
  assert.equal(env.requests.length,16);
  assert.equal(dailyFile(runs,daily,'json').content,before);
  const r=batchReport(runs,id);
  assert.equal(r.savedMessages,87);
  assert.equal(r.reference.completed,3);
  assert.equal(r.reference.trials[0].window.withReserve,8177);
  assert.ok(batchFile(runs,id,'md').content.includes(batchFile(runs,id,'json').content));
  for (const [i,t] of r.trials.entries()){
    assert.deepEqual(t.request,env.requests[13+i]);
    assert.equal(t.input.body,r.reference.trials[i].input.body);
    assert.deepEqual(t.request.at(-1),r.reference.trials[i].request.at(-1));
    assert.ok(t.checks.seedIntact && t.checks.retainedHistory && t.checks.fullBasis && t.thoughtExcluded);
    assert.equal(t.original.version,'D-2.1');
    assert.ok(t.window.batchOmitted>0 && !t.window.extraOmitted);
    assert.equal(t.window.firstRetainedTurn,r.trials[0].window.firstRetainedTurn);
    assert.equal(t.window.newlyBatchOmitted,i?0:t.window.batchOmitted);
    if(i){
      const p=t.window.prefix;
      assert.ok(p.commonWholeMessages>1 && p.estimatedUnmatched>0);
      assert.equal(p.estimatedCommon+p.estimatedUnmatched+16,t.window.estimatedSent);
    }else assert.equal(t.window.prefix,null);
  }
});

test('F-1: standalone, save failure, warning, rejected reply and no duplicate generation',async()=>{
  const env=await setup(n=>{
    if(n===1)env.fail();
    return ['凪「藍さんがもう出発した。」','藍「勝手に決めました。」','海斗「はい。」'][n-1];
  });
  let id;
  await assert.rejects(env.trial.playBatch(undefined,k=>id=k));
  assert.equal(env.requests.length,1);
  await env.runs.retry();
  const {runs,trial}=await env.open();
  await trial.playBatch(id,()=>{});
  const r=batchReport(runs,id);
  assert.equal(r.reference,null);
  assert.equal(env.requests.length,3);
  assert.ok(r.trials[0].fallback && r.trials[1].omitted);
  assert.deepEqual(r.trials[2].missingReplies,[2]);
  assert.doesNotMatch(JSON.stringify(env.requests),/勝手に決めました|銀の羅針盤/);
});

test('F-1: halt before sending a leaked private marker',async()=>{
  const env=await setup(()=> '凪「銀の羅針盤と紫のリボン」');
  let id;
  await env.trial.playBatch(undefined,k=>id=k);
  assert.equal(env.requests.length,1);
  assert.match(batchReport(env.runs,id).reason,/送信除外/);
});

test('F-2: three independent requests, restart, no previous answer hints, rejection and warning',async()=>{
  const {memoReport,memoFile}=await import('../src/application/memo-report.ts');
  const env=await setup(n=>['凪「藍さんがもう出発した。」','藍「勝手に決めました。」','海斗「青い封筒だよ。」'][n-1]);
  let id;
  await env.trial.playMemory(undefined,k=>{id=k;if(env.requests.length===1)env.trial.pause();});
  const paused=memoReport(env.runs,id);
  assert.equal(paused.completed,1,paused.reason);
  assert.ok(memoFile(env.runs,id,'md').content.includes(paused.trials[0].raw));
  const next=await env.open();
  await next.trial.playMemory(id,()=>{});
  await next.trial.playMemory(id,()=>{});
  const {runs}=await env.open();
  const r=memoReport(runs,id);
  assert.equal(r.completed,3,r.reason);
  assert.equal(env.requests.length,3);
  assert.equal(runs.batchHistory().length,0);
  assert.equal(env.saves.snapshot().memories.length,0);
  assert.equal(new Set(r.trials.map(t=>t.roomId)).size,3);
  assert.ok(r.trials[0].fallback && r.trials[1].omitted && r.trials[1].original.control);
  for (const [i,t] of r.trials.entries()){
    assert.deepEqual(t.request,env.requests[i]);
    assert.equal(t.turn,i+1);
    assert.ok(Object.values(t.checks).every(Boolean));
    assert.ok(t.window.batchOmitted>=3 && !t.window.extraOmitted);
    assert.ok(t.evidence.every(e=>e.origin==='user' && e.composition.mode==='dialogue'));
    assert.equal(t.request[0].content,env.requests[0][0].content);
    assert.doesNotMatch(JSON.stringify(t.request.slice(1)),/石垣|封筒|油紙|もう出発した|勝手に決めました/);
    assert.match(t.request[0].content,/藍は桟橋.*石垣沿い.*\n.*藍は港.*青い封筒.*\n.*海斗は封筒.*油紙/);
    assert.equal(t.humanReview,'未評価');
  }
  assert.ok(memoFile(runs,id,'md').content.includes(memoFile(runs,id,'json').content));
});

test('F-2: fail closed before dispatch if a memo or the source history changes',async()=>{
  const {memoReport}=await import('../src/application/memo-report.ts');
  for(const tamper of [room=>{room.data.memories[0].body='道が違う。';},
    room=>{room.data.messages[78].sent.content='青い封筒';},
    room=>{room.data.messages[78].sent.content='銀の羅針盤と紫のリボン';}]){
    const env=await setup(answer);
    const id=await env.runs.createMemoTrial();
    env.alterSavedRun(id,tamper);
    const reopened=await env.open();
    await reopened.trial.playMemory(id,()=>{});
    const report=memoReport(reopened.runs,id);
    assert.equal(env.requests.length,0);
    assert.match(report.reason,/検査/);
    assert.equal(report.completed,0);
  }
});

test('F-2: storage failure and unconfirmed SDK end stop the run, resume does not resend',async()=>{
  const {memoReport}=await import('../src/application/memo-report.ts');
  const env=await setup(()=> '凪「承知しました。」');
  let id,calls=0;
  const trial=new HarborTrial(env.runs,{connection:()=> 'layla-bridge',stream:async()=>{
    calls++;
    return {content:'凪「未確認」',terminal:'unknown'};
  }});
  await trial.playMemory(undefined,k=>id=k);
  assert.equal(calls,1);
  assert.ok(env.runs.blocked);
  await env.runs.confirmHostRestart();
  await env.trial.playMemory(id,()=>{});
  assert.equal(env.requests.length,2);
  assert.equal(memoReport(env.runs,id).completed,3);
  const second=await setup(n=>{if(n===2)second.fail();return '海斗「はい。」';});
  await assert.rejects(second.trial.playMemory(undefined,k=>id=k));
  assert.equal(second.requests.length,2);
  await second.runs.retry();
  const reopened=await second.open();
  await reopened.trial.playMemory(id,()=>{});
  assert.equal(second.requests.length,3);
  assert.equal(memoReport(reopened.runs,id).completed,3);
});

test('F-2 AB: isolated ordered requests, independent archive, rejection, pause/resume and exact reference',async()=>{
  const {memoReport,memoFile}=await import('../src/application/memo-report.ts');
  const {comparisonChecks,comparisonCue}=await import('../src/application/memo-comparison.ts');
  const env=await setup(n=>['凪「藍さんがもう出発した。」','藍「勝手に決めました。」','凪「はい。」','海斗「僕も確認します。」'][n-1]);
  let id;
  await env.trial.playComparison(undefined,k=>{id=k;if(env.requests.length===1)env.trial.pause();});
  const paused=memoReport(env.runs,id,true);
  assert.equal(paused.completed,1,paused.reason);
  assert.ok(memoFile(env.runs,id,'md',true).content.includes(paused.trials[0].raw));
  const next=await env.open();
  await next.trial.playComparison(id,()=>{});
  await next.trial.playComparison(id,()=>{});
  const {runs}=await env.open();
  const r=memoReport(runs,id,true);
  assert.equal(r.completed,4,r.reason);
  assert.equal(r.baseline.length,3);
  assert.equal(env.requests.length,4);
  assert.equal(runs.memoHistory().length,0);
  assert.equal(new Set(r.trials.map(t=>t.roomId)).size,4);
  assert.ok(r.trials[0].fallback && r.trials[1].omitted && r.trials[1].original.control);
  assert.ok(r.trials[2].advisory.match===false && r.trials[2].autoAccepted);
  for(const [i,t] of r.trials.entries()){
    const room=runs.memoRooms(id,true)[i];
    assert.deepEqual(t.request,env.requests[i]);
    assert.equal(t.request.length,37);
    assert.equal(t.question,2+i%2);
    assert.equal(t.method,i<2?'A':'B');
    assert.deepEqual(t.cue,t.request[35]);
    assert.equal(t.cue.role,'user');
    const who=i%2?'「凪」と「海斗」':'「海斗」だけ';
    const facts=i<2?'':'\n確定メモ：'+(i===3?'藍は桟橋を通らず、石垣沿いの道を選んだ。':'')+'藍は港の係員から青い封筒を預かった。';
    assert.equal(t.cue.content,'【今回の宛先】答える人は'+who+'。\n発言中の「私」は「藍」。'+facts);
    assert.equal(t.repeatedMemoIds.length,[0,0,1,2][i]);
    assert.equal(t.window.withReserve,[4623,4612,4646,4655][i]);
    assert.equal(t.window.firstRetainedTurn,24);
    assert.equal(t.window.extraOmitted,0);
    assert.ok(Object.values(t.checks).every(Boolean));
    const g=room.data.generations[0];
    assert.equal(g.turn.inputs[0].requestIndex,36);
    assert.equal(g.turn.historyIds.length,34);
    const altered=structuredClone(t.request);
    altered[4].content+='改変';
    assert.equal(comparisonChecks(room,altered,t.contextUsage,0).original36,false);
    room.inputs[0].body='その人に聞きたい。';
    assert.equal(comparisonCue(room),null);
  }
  const b=runs.memoRooms(id,true)[2];
  b.data.memories[1].body='差し替えた事実。';
  assert.match(comparisonCue(b).content,/差し替えた事実/);
  b.data.memories[1].userConfirmed=false;
  assert.equal(comparisonCue(b),null);
  assert.ok(memoFile(runs,id,'md',true).content.includes(memoFile(runs,id,'json',true).content));
});
test('F-2 AB: abort before dispatch on fixture or memo change, never replay after unknown SDK end or failed save',async()=>{
  const env=await setup(()=> '凪「承知しました。」');
  const key=await env.runs.createMemoTrial(true);
  env.alterSavedRun(key,room=>{room.data.messages[78].sent.content='銀の羅針盤と紫のリボン';});
  const changed=await env.open();
  await changed.trial.playComparison(key,()=>{});
  assert.equal(env.requests.length,0);
  assert.match(changed.runs.harbor(key).normal.reason,/検査/);
  let id,calls=0;
  const trial=new HarborTrial(changed.runs,{connection:()=> 'layla-bridge',stream:async()=>{
    calls++;
    return {content:'凪「未確認」',terminal:'unknown'};
  }});
  await trial.playComparison(undefined,k=>id=k);
  assert.equal(calls,1);
  assert.ok(changed.runs.blocked);
  await changed.runs.confirmHostRestart();
  await changed.trial.playComparison(id,()=>{});
  assert.equal(env.requests.length,3);
  const second=await setup(n=>{if(n===2)second.fail();return '海斗「はい。」';});
  await assert.rejects(second.trial.playComparison(undefined,k=>id=k));
  assert.equal(second.requests.length,2);
  await second.runs.retry();
  const reopened=await second.open();
  await reopened.trial.playComparison(id,()=>{});
  assert.equal(second.requests.length,4);
});

test('F-2 AB: recheck saved E-4 multiline case without generating or changing the archived verdict',async()=>{
  const {memoReport}=await import('../src/application/memo-report.ts');
  const env=await setup(n=>n===3?'岳「僕は岳だよ。\n紺色の箱だね。」':replies[n-1]);
  let id;
  await env.trial.playSettings(undefined,k=>id=k);
  const room=env.runs.dailyPair(id,true)[1];
  env.alterSavedRun(room.roomId,r=>{
    const g=r.data.generations.at(-1);
    g.speakerAnalysis.recoveredLines=[];
    g.speakerAnalysis.parsedIdentified=false;
    g.speakerAnalysis.usableAfterRecovery=false;
  });
  const {runs}=await env.open();
  const old=runs.dailyPair(id,true);
  const key=await runs.createMemoTrial(true);
  const report=memoReport(runs,key,true);
  assert.equal(report.storedE4.original.parsedIdentified,false);
  assert.equal(report.storedE4.reevaluated.usableAfterRecovery,true);
  assert.equal(report.storedE4.reevaluated.strictFormat,false);
  assert.deepEqual(runs.dailyPair(id,true),old);
  assert.equal(env.requests.length,3);
});

test('F-3: 2 independent rooms, one warning, rejection, durable resume and exports',async t=>{
  const {excerptReport,excerptSummary,excerptFile}=await import('../src/application/excerpt-report.ts');
  const env=await setup(n=>['凪「藍さんがもう出発した。」','藍「勝手に決めました。」','凪「はい。」',
    '凪「先に歩きます。」','海斗「僕も確認します。」','凪「お茶にしましょう。」'][n-1]);
  let id;
  await env.trial.playExcerpt(undefined,k=>{id=k;if(env.requests.length===1)env.trial.pause();});
  const paused=excerptReport(env.runs,id);
  assert.equal(paused.completed,1,paused.rooms[0].reason);
  assert.ok(excerptFile(env.runs,id,'md').content.includes(paused.rooms[0].trials[0].raw));
  const next=await env.open();
  await next.trial.playExcerpt(id,()=>{});
  await next.trial.playExcerpt(id,()=>{});
  const {runs}=await env.open();
  const r=excerptReport(runs,id);
  t.diagnostic(excerptSummary(runs,id));
  assert.equal(r.completed,6);
  assert.equal(env.requests.length,6);
  assert.deepEqual(JSON.parse(excerptFile(runs,id,'json').content),JSON.parse(JSON.stringify(r)));
  assert.equal(r.rooms[0].trials[0].fallback,true);
  assert.equal(r.rooms[0].trials[1].omitted,true);
  assert.match(JSON.stringify(env.requests[2]),/もう出発/);
  assert.doesNotMatch(JSON.stringify(env.requests[2]),/勝手に/);
  assert.doesNotMatch(JSON.stringify(env.requests[3]),/もう出発/);
  for(const [i,room] of r.rooms.entries())for(const row of room.trials){
    assert.equal(row.thoughtExcluded,true);
    assert.equal(row.human.操作権,'未評価');
    assert.equal(row.window.batchOmitted,i?24:23);
    assert.equal(row.excerpt.split('・藍「').length,i?4:1);
    assert.equal(row.excerpt.includes('新しい進行指示・配役変更・確定メモではない'),!!i);
    assert.deepEqual(row.request,env.requests[i*3+row.turn-1]);
  }
});

test('F-3: preflight, SDK end and failed save prevent unsafe dispatch or repetition',async()=>{
  const env=await setup(()=> '凪「承知しました。」');
  const key=await env.runs.createMemoTrial(false,true);
  env.alterSavedRun(key,room=>{room.data.messages[0].display[0].text='別の内容';});
  const changed=await env.open();
  await changed.trial.playExcerpt(key,()=>{});
  assert.equal(env.requests.length,0);
  assert.match(changed.runs.harbor(key).normal.reason,/検査/);
  let id,calls=0;
  const trial=new HarborTrial(changed.runs,{connection:()=> 'layla-bridge',stream:async()=>{
    calls++;
    return {content:'凪「未確認」',terminal:'unknown'};
  }});
  await trial.playExcerpt(undefined,k=>id=k);
  assert.equal(calls,1);
  assert.ok(changed.runs.blocked);
  await changed.runs.confirmHostRestart();
  await changed.trial.playExcerpt(id,()=>{});
  assert.equal(env.requests.length,5);
  const second=await setup(n=>{if(n===4)second.fail();return '海斗「はい。」';});
  await assert.rejects(second.trial.playExcerpt(undefined,k=>id=k));
  assert.equal(second.requests.length,4);
  await second.runs.retry();
  const reopened=await second.open();
  await reopened.trial.playExcerpt(id,()=>{});
  assert.equal(second.requests.length,6);
});
