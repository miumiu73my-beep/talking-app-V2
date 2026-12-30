import { sentInputRecords } from '../chat/turns.ts';
import { visibleToModel } from '../core/domain/thought-policy.ts';
import { fixedRoleplay } from '../llm/roleplay-prompt.ts';
import { currentInput, roleplayInput } from '../llm/roleplay-input.ts';
import { normalOptions } from './chat-generation.ts';
import { chatEvaluator } from './chat-evaluation.ts';
import type { ComparisonRuns, HarborRun } from './comparison-runs.ts';
import { longFixture, privateMarker, recentEvent, recentRoute, seedCount } from './daily-fixture.ts';
import { harborReport } from './harbor-report.ts';
import { evaluateTrial } from './harbor-trial.ts';
import type { TextFile } from './ports/text-export.ts';

type Row = ReturnType<typeof harborReport>['trials'][number];

function metrics(rows:Row[]) {
  const sent = rows.filter(r=>r.request);
  const automatic = sent.filter(r=>r.automatic);
  const ratio = (items:Row[], ok:(row:Row)=>boolean) => {
    const passed = items.filter(ok).length;
    return {passed,total:items.length,percent:items.length ? Math.round(1000*passed/items.length)/10 : null};
  };
  const mean = (key:'ttftMs'|'totalMs') => {
    const values = sent.flatMap(r=>r[key]===null ? [] : [r[key]]);
    return values.length ? Math.round(values.reduce((a,b)=>a+b,0)/values.length) : null;
  };
  return {
    dispatched:sent.length, accepted:sent.filter(r=>r.saved.accepted).length,
    auto:ratio(automatic,r=>r.autoAccepted===true), fallback:sent.filter(r=>r.fallback).length,
    rejected:sent.filter(r=>r.omitted).length, rawControl:sent.filter(r=>r.evaluation?.control).length,
    candidateControl:sent.filter(r=>r.control).length, suspect:sent.filter(r=>r.suspect).length,
    speaker:ratio(sent.filter(r=>r.evaluation?.requiredSpeaker!=null),r=>!!r.evaluation?.requiredSpeaker),
    direction:ratio(sent.filter(r=>r.directionObeyed!==null),r=>!!r.directionObeyed),
    thought:ratio(sent.filter(r=>r.thoughtExcluded!==null),r=>!!r.thoughtExcluded),
    waitStops:sent.filter(r=>r.waiting).length, continued:sent.filter(r=>r.continuedAfterQuestion).length,
    corrections:sent.reduce((n,r)=>n+r.changes.length,0),meanTtftMs:mean('ttftMs'),meanTotalMs:mean('totalMs'),
  };
}

function measured(room:HarborRun, row:Row) {
  const meta = room.normal.integration!;
  const original = meta.original.find(r=>r.id===row.generationId) ?? null;
  const {evaluation,...rest} = row;
  const publicRoute = meta.stage==='conversation' && row.turn>=5 || meta.stage==='history';
  return { ...rest, source:'trial', number:row.turn+(meta.stage==='history'?10:0),
    original, reevaluation:evaluation,
    advisory:row.warnings.filter(i=>['suspect','pace','language'].includes(i.kind)),
    confirmedControl:{raw:original?.control ?? null,candidate:row.control},
    falsePositiveReview:row.suspect ? {
      status:'要人手確認',publicRoute:publicRoute ? recentRoute : null,
      passages:row.warnings.filter(i=>i.kind==='suspect').map(i=>i.text),
    } : null };
}

export function historyChecks(room:HarborRun, row:Row) {
  const {messages,generations,rooms} = room.data;
  const g = generations.find(item=>item.id===row.generationId);
  const usage = g?.turn?.usage;
  if (!row.request || !g?.turn || !usage) return null;
  const snapshot = rooms[0]!.snapshot;
  const fixed = fixedRoleplay(snapshot,'headings','natural',normalOptions.promptVersion);
  const input = messages.find(m=>m.id===row.messageId)!;
  const earlier = messages.slice(0,messages.indexOf(input));
  const sent = sentInputRecords(generations);
  const expected = earlier.flatMap(m=>{
    const wire = m.sent ?? sent.get(m.id);
    return wire && visibleToModel(m,'P2') && m.composition?.mode!=='direction' ? [wire] : [];
  });
  const retained = expected.slice(usage.omittedMessages);
  const kept = row.request.slice(1,1+usage.sentMessages);
  const final = row.final ?? row.restored ?? '';
  const mentions = (word:string)=>kept.some(m=>m.content.includes(word));
  const seed = messages.slice(0,seedCount);
  const intact = longFixture.history.every((p,i)=>seed[2*i]?.display[0]?.text===p.user.body &&
    seed[2*i+1]?.display[0]?.text===p.assistant.body) && seed[seedCount-1]?.display[0]?.text===privateMarker;
  return {
    phase:room.normal.integration?.stage==='batch' ? '一括整理' : ['上限到達前','自動省略','省略後の継続'][row.turn-1],
    estimatedBeforeWithReserve:usage.before+usage.reserve,estimatedAfterWithReserve:usage.after+usage.reserve,
    omittedTurns:usage.omitted, limit:usage.limit,
    budgetOK:usage.after+usage.reserve<=usage.limit && (room.normal.integration?.stage==='batch' || (row.turn===1 ?
      usage.omitted===0 && usage.before+usage.reserve>=usage.limit-100 :
      usage.omitted>0 && usage.before+usage.reserve>usage.limit)),
    fixedAndCast:row.request[0]?.content===Object.values(fixed).filter(Boolean).join('\n\n'),
    latestInput:row.request[row.request.length-1]?.content===roleplayInput(snapshot,input,currentInput),
    retainedHistory:retained.length===kept.length && retained.every((m,i)=>m.role===kept[i]?.role && m.content===kept[i]?.content),
    thoughtExcluded:row.thoughtExcluded, routeInHistory:mentions(recentRoute),eventInHistory:mentions(recentEvent),
    routeInReply:final.includes(recentRoute),eventInReply:final.includes(recentEvent),
    expectedKeywords:row.turn===1?[recentRoute]:row.turn===2?[recentEvent]:[recentRoute,recentEvent],
    seedIntact:intact, savedBeforeRequest:g.turn.basis.length,
    fullBasis:intact && g.turn.basis.length===earlier.length+1 && g.turn.basis.every((id,i)=>messages[i]?.id===id),
    omissionPolicy:'確認操作なしで自動調整',
  };
}

export function dailyReport(runs:ComparisonRuns,id:string) {
  const [chat,history] = runs.dailyPair(id);
  const a = harborReport(chat), b = harborReport(history);
  const meta = chat.normal.integration!;
  const previous = meta.baseline ? runs.harbor(meta.baseline) : null;
  const baseline = previous && harborReport(previous);
  const comparison = previous && baseline ? {
    roomId:previous.roomId,createdAt:baseline.createdAt,settings:baseline.settings,
    note:'A-5-3の保存原文と採用記録。旧版の評価欄は当時の停止版に従う再計算。当初判定の保存がない項目は未取得。',
    metrics:metrics(baseline.trials),
    trials:baseline.trials.filter(t=>t.request).map(t=>{
      const g = previous.data.generations.find(v=>v.id===t.generationId)!;
      return {turn:t.turn,attempt:t.attempt,input:t.input,raw:t.raw,kept:t.kept,final:t.final,
        decision:t.decision,autoAccepted:t.autoAccepted,ttftMs:t.ttftMs,totalMs:t.totalMs,
        original:null, recordedStop:g.stop, recordedSpeaker:g.speakerAnalysis, recordedAudit:g.audit,
        versionReplay:t.evaluation,reevaluation:evaluateTrial(previous,t.turn-1,g)};
    }),
  } : null;
  const expectedInputs = Math.max(b.completed,b.trials.length);
  const expectedSaved = seedCount+expectedInputs+history.data.generations.filter(g=>g.turn?.resolution==='accepted').length;
  const historyTrials = b.trials.map(r=>({...measured(history,r),checks:historyChecks(history,r)}));
  return {
    title:'日常会話総合試験 D-4',id,createdAt:a.createdAt,commit:meta.commit,
    completed:a.completed+b.completed,planned:13,reason:a.completed===10?b.reason:a.reason,
    settings:{...a.settings,evaluator:chatEvaluator,host:'Layla本体の従来設定（端末側の設定値は取得不可）'},
    conversation:{roomId:chat.roomId,metrics:metrics(a.trials),trials:a.trials.map(r=>measured(chat,r))},
    history:{roomId:history.roomId,metrics:metrics(b.trials),
      synthetic:{source:'synthetic',turns:longFixture.history.length,messages:history.data.messages.slice(0,seedCount)},
      note:'過去の情報の想起は採点対象外。直近の参照は語句の一致を参考表示。省略の確認ダイアログは試験経路にない。',
      savedMessages:history.data.messages.length,expectedSaved,
      allSaved:history.data.messages.length===expectedSaved && history.data.messages.every(m=>!m.deletedAt) &&
        historyTrials.every(t=>!t.request || (t.checks?.seedIntact && t.checks.fullBasis)) &&
        b.trials.every(t=>history.data.messages.some(m=>m.id===t.messageId && m.display[0]?.text===t.input.body)) &&
        history.data.generations.every(g=>g.turn?.resolution!=='accepted'||history.data.messages.some(m=>m.id===g.turn?.acceptedId)),
      trials:historyTrials},
    comparison,
  };
}

type Report = ReturnType<typeof dailyReport>;
function summary(r:Report) {
  const ratio = (s:ReturnType<typeof metrics>['auto'])=>s.passed+'/'+s.total+(s.percent===null?'（未計測）':'（'+s.percent+'%）');
  const stats = (label:string,m:ReturnType<typeof metrics>)=>[
    label+'　送信 '+m.dispatched+' ／ 採用 '+m.accepted+' ／ 自動採用 '+ratio(m.auto)+' ／ 警告確認後の採用 '+m.fallback+' ／ 履歴除外 '+m.rejected,
    '操作権違反（原文／候補）'+m.rawControl+'／'+m.candidateControl+' ／ 代筆疑い '+m.suspect+'（誤警告は要確認） ／ 簡体字修正 '+m.corrections,
    '話者遵守 '+ratio(m.speaker)+' ／ 進行指示 '+ratio(m.direction)+' ／ 返答待ち停止 '+m.waitStops+' ／ 質問後の継続 '+m.continued+' ／ 心の声除外 '+ratio(m.thought),
    '平均TTFT '+(m.meanTtftMs??'未計測')+' ms ／ 平均生成 '+(m.meanTotalMs??'未計測')+' ms',
  ];
  const issues = [...r.conversation.trials,...r.history.trials].flatMap(t=>{
    const flags = [...new Set(t.warnings.map(i=>i.reason))];
    if (t.omitted) flags.push('採用拒否');
    if (t.error) flags.push(t.error);
    if (t.reevaluation?.requiredSpeaker===false) flags.push('指定話者不一致');
    if (t.directionObeyed===false) flags.push('進行指示不遵守');
    if (t.confirmedControl.raw) flags.push('原文操作権違反');
    if (t.thoughtExcluded===false) flags.push('心の声混入');
    return flags.length ? [t.number+'回目 '+flags.join('、')+'　'+(t.raw??'')] : [];
  });
  return [r.title+'　'+r.completed+' / 13　'+r.reason,r.createdAt,
    '港・自然文 '+r.settings.promptVersion+' ／ 停止 '+r.settings.stopVersion+' ／ 評価 '+r.settings.evaluator+
    ' ／ P2 ／ '+r.settings.preset+' ／ 文脈 '+r.settings.context+' ／ '+r.settings.host,
    ...stats('通常会話',r.conversation.metrics),...stats('長期履歴',r.history.metrics),
    '合成履歴 '+r.history.synthetic.turns+'ターン＋心の声1件 ／ 保存 '+r.history.savedMessages+'/'+r.history.expectedSaved+
      (r.history.allSaved?'（一致）':'（要確認）')+' ／ 省略時の確認操作なし',
    ...r.history.trials.map(t=>{
      const c=t.checks;
      return t.number+'回目 '+(!c?'未計測':c.phase+'　予約込み概算 '+c.estimatedBeforeWithReserve+' → '+c.estimatedAfterWithReserve+
        ' ／ 省略 '+c.omittedTurns+'ターン ／ '+(c.fullBasis&&c.fixedAndCast&&c.latestInput&&c.thoughtExcluded&&c.budgetOK&&c.retainedHistory&&c.routeInHistory&&c.eventInHistory?'送信検査合格':'送信検査要確認')+
        ' ／ 応答の語句一致 '+([c.routeInReply?recentRoute:'',c.eventInReply?recentEvent:''].filter(Boolean).join('・')||'なし')+
        ' ／ TTFT '+(t.ttftMs??'未計測')+' ms ／ 総生成 '+(t.totalMs??'未計測')+' ms');
    }),
    ...(r.comparison?stats('比較用 A-5-3 '+r.comparison.createdAt,r.comparison.metrics):['比較用 A-5-3 完了記録なし']),
    '代表的な問題例（最大3件）',...issues.slice(0,3)].join('\n');
}

export function dailySummary(runs:ComparisonRuns,id:string) { return summary(dailyReport(runs,id)); }

export function dailyFile(runs:ComparisonRuns,id:string,format:'md'|'json'):TextFile {
  const report=dailyReport(runs,id);
  const json=JSON.stringify(report,null,2);
  const content=format==='json'?json:[
    '# '+report.title,summary(report).split('\n').join('  \n'),
    '## 試験の応答（合成履歴を除く）',
    ...[...report.conversation.trials,...report.history.trials].flatMap(t=>[
      '### '+t.number+'回目　'+t.input.mode+'　'+t.input.body,
      t.decision+' ／ TTFT '+(t.ttftMs??'未計測')+' ms ／ 総生成 '+(t.totalMs??'未計測')+' ms',
      '原文の操作権違反 '+(t.confirmedControl.raw===null?'未判定':t.confirmedControl.raw?'あり':'なし')+
        ' ／ 参考警告 '+(t.advisory.map(i=>i.reason).join('、')||'なし')+
        ' ／ 指定話者 '+(t.requiredSpeaker==null?'対象外':t.requiredSpeaker?'遵守':'不遵守'),
      '受信原文',t.raw??'未受信','最終採用文',t.final??'未採用']),
    '## 全記録（JSON）','original は生成時の判定、reevaluation は保存原文の再評価。synthetic は合成履歴。',
    '```json',json,'```'].join('\n\n');
  return {name:'talking-novel-v2-d-4-'+id+'.'+format,content,mime:format==='json'?'application/json':'text/plain'};
}
