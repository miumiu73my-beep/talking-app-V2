import type { LlmMessage } from '../core/domain/conversation.ts';
import { currentInput } from '../llm/roleplay-input.ts';
import { prefix } from '../diagnostics/metrics.ts';
import { batchStart, batchTarget, messageCost } from '../llm/context-budget.ts';
import type { ComparisonRuns, HarborRun } from './comparison-runs.ts';
import { chatEvaluator } from './chat-evaluation.ts';
import { historyChecks } from './daily-report.ts';
import { harborReport } from './harbor-report.ts';
import type { TextFile } from './ports/text-export.ts';

function measure(room: HarborRun) {
  const report = harborReport(room);
  const meta = room.normal.integration!;
  let previous: LlmMessage[] | null = null;
  let omitted = 0;
  const trials = report.trials.map(row=>{
    const request = row.request;
    const u = row.contextUsage;
    const stats = room.normal.windowStats?.find(s=>s.messageId===row.messageId);
    const match = previous && request ? prefix(previous,request) : null;
    const common = match && request ? messageCost(request.slice(0,match.commonWholeMessages)) : null;
    const window = request && u ? {
      estimatedSent:u.after, withReserve:u.after+u.reserve, beforeWithReserve:u.before+u.reserve,
      firstRetainedTurn:u.sentMessages ? u.omitted+1 : null,
      batchOmitted:stats?.batchOmitted ?? 0, extraOmitted:stats?.extraOmitted ?? u.omitted,
      newlyBatchOmitted:stats ? stats.batchOmitted-omitted : 0, events:stats?.events ?? [],
      prefix:match && common!==null ? {...match,estimatedCommon:common,
        estimatedUnmatched:messageCost(request)-common} : null,
    } : null;
    if (request) {
      previous = request;
      omitted = stats?.batchOmitted ?? 0;
    }
    const {evaluation,...rest} = row;
    return {...rest, window, checks:historyChecks(room,row),
      original:meta.original.find(o=>o.id===row.generationId) ?? null, reevaluation:evaluation};
  });
  return {...report, title:room.normal.windowStats ? '履歴一括整理 F-1' : 'D-4 長期履歴（参考）',
    settings:{...report.settings,inputVersion:currentInput,evaluator:chatEvaluator,host:'実効モデル・設定は未取得'},
    commit:meta.commit,savedMessages:room.data.messages.length,trials};
}

export function batchReport(runs: ComparisonRuns,id:string) {
  const room = runs.harbor(id);
  const baseline = room.normal.integration!.baseline;
  return {...measure(room), mode:'batch', batchStart,batchTarget,
    planned:3, reference:baseline ? measure(runs.dailyPair(baseline)[1]) : null,
    note:'Laylaの実効モデル・設定は未取得。D-4は参考値。先頭一致と残りの概算はメッセージ単位で共通加算16を除く。再読込量・キャッシュ動作は不明。人物・選択・預かり物の意味は原文と採用文で要確認。'};
}

function summary(r:ReturnType<typeof batchReport>) {
  const lines = (rows:typeof r.trials)=>rows.map(t=>{
    const w = t.window;
    return t.turn+'回目　TTFT '+(t.ttftMs??'—')+' ms ／ 総時間 '+(t.totalMs??'—')+' ms　'+t.decision+
      (w ? '\n予約込み '+w.beforeWithReserve+' → '+w.withReserve+' ／ 送信 '+w.estimatedSent+
        ' ／ 一括累計 '+w.batchOmitted+' ／ 追加 '+w.extraOmitted+' ／ 先頭 '+(w.firstRetainedTurn??'なし')+
        (w.prefix ? '\n先頭一致 '+w.prefix.commonWholeMessages+'件 ／ 概算一致 '+w.prefix.estimatedCommon+' ／ 残り '+w.prefix.estimatedUnmatched : '') : '');
  });
  return [r.title,'処理済み '+r.completed+' / 3　採用 '+r.accepted,r.reason,...lines(r.trials),
    ...(r.reference ? [r.reference.title,...lines(r.reference.trials)] : ['D-4の比較記録なし']),r.note].filter(Boolean).join('\n');
}

export function batchSummary(runs:ComparisonRuns,id:string) {
  return summary(batchReport(runs,id));
}

export function batchFile(runs:ComparisonRuns,id:string,format:'md'|'json'):TextFile {
  const report = batchReport(runs,id);
  const json = JSON.stringify(report,null,2);
  return {name:'talking-novel-v2-f-1-'+id+'.'+format, mime:format==='json'?'application/json':'text/plain',
    content:format==='json'?json:['# '+summary(report),'```json',json,'```'].join('\n')};
}
