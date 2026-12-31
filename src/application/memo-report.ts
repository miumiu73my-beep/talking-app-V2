import { replyAdvisory } from '../llm/reply-advisory.ts';
import { memoBaseline } from '../diagnostics/memo-baseline.ts';
import { longFixture } from './daily-fixture.ts';
import type { ComparisonRuns } from './comparison-runs.ts';
import type { TextFile } from './ports/text-export.ts';
import { harborReport } from './harbor-report.ts';
import { facts, memoChecks } from './memo-fixture.ts';
import { currentInput } from '../llm/roleplay-input.ts';
import { chatEvaluator } from './chat-evaluation.ts';

export function archivedReview() {
  return memoBaseline.map((record,i)=>({...record,turn:i+1,
    advisory:replyAdvisory(longFixture.snapshot,longFixture.inputs[i]!,record.raw)}));
}

export function memoReport(runs:ComparisonRuns,id:string) {
  const rooms = runs.memoRooms(id);
  const reports = rooms.map(harborReport);
  const trials = reports.flatMap((report,i)=>{
    const room = rooms[i]!;
    return report.trials.map(({evaluation,...row})=>{
      const u = row.contextUsage;
      const stats = room.normal.windowStats?.find(s=>s.messageId===row.messageId);
      return {...row,turn:i+1,roomId:room.roomId,
        original:room.normal.integration!.original.find(r=>r.id===row.generationId) ?? null,
        reevaluation:evaluation,
        advisory:row.raw ? replyAdvisory(room.data.rooms[0]!.snapshot,row.input,row.raw) : null,
        checks:row.request && u ? memoChecks(room,row.request,u) : null,
        window:u && stats ? {...stats,firstRetainedTurn:u.omitted+1,estimatedSent:u.after,
          beforeWithReserve:u.before+u.reserve,withReserve:u.after+u.reserve} : null,
        savedMessages:room.data.messages.length,memories:room.data.memories,
        evidence:room.data.memories.map(m=>room.data.messages.find(p=>p.id===m.memo?.evidenceId)),
        humanReview:'未評価'};
    });
  });
  return {title:'固定メモ試験 F-2',id,createdAt:reports[0]!.createdAt,commit:rooms[0]!.normal.integration!.commit,
    planned:3,completed:reports.reduce((n,r)=>n+r.completed,0),accepted:reports.reduce((n,r)=>n+r.accepted,0),
    reason:reports.find(r=>r.reason)?.reason ?? '',settings:{...reports[0]!.settings,inputVersion:currentInput,
      evaluator:chatEvaluator,history:'batch',host:'Laylaの実効モデル・設定は未取得'},
    note:'各回独立。前の回答は次の履歴に加えない。F-1と根拠の位置と履歴が異なるため速度・品質の比較は参考。送信検査と意味の評価は別。',
    facts,trials};
}

function summary(report:ReturnType<typeof memoReport>) {
  return [report.title,'処理済み '+report.completed+' / 3　採用 '+report.accepted,report.reason,report.note,
    '人手で確認する事実',...facts.map(f=>'・'+f.body),
    '封筒の中身や包装完了は未確定です。言い換え、人物の取り違え、根拠のない追加も確認してください。',
    ...report.trials.flatMap(t=>[
      t.turn+'回目　'+t.input.body,
      t.decision+' ／ TTFT '+(t.ttftMs??'—')+' ms ／ 総時間 '+(t.totalMs??'—')+' ms ／ SDK '+(t.nativeEnd??'—'),
      '送信検査 '+(t.checks ? Object.values(t.checks).every(Boolean)?'一致':'不一致':'未検査')+
        ' ／ 予約込み '+(t.window?.withReserve??'—')+' ／ 先頭ターン '+(t.window?.firstRetainedTurn??'—'),
      '当初 '+JSON.stringify(t.original)+' ／ 補助 '+JSON.stringify(t.advisory),
      '最終採用文　'+(t.final??'なし'), '停止後候補　'+(t.kept??'なし'),
    ])].filter(Boolean).join('\n');
}

export function memoSummary(runs:ComparisonRuns,id:string) {
  return summary(memoReport(runs,id));
}

export function memoFile(runs:ComparisonRuns,id:string,format:'md'|'json'):TextFile {
  const report = memoReport(runs,id);
  const json = JSON.stringify(report,null,2);
  return {name:'talking-novel-v2-f-2-'+id+'.'+format,mime:format==='json'?'application/json':'text/plain',
    content:format==='json'?json:['# '+summary(report),'```json',json,'```'].join('\n')};
}
