import { replyAdvisory } from '../llm/reply-advisory.ts';
import { memoBaseline } from '../diagnostics/memo-baseline.ts';
import { longFixture } from './daily-fixture.ts';
import type { ComparisonRuns } from './comparison-runs.ts';
import type { TextFile } from './ports/text-export.ts';
import { harborReport } from './harbor-report.ts';
import { comparisonCase, comparisonChecks, comparisonCue } from './memo-comparison.ts';
import { facts, memoChecks } from './memo-fixture.ts';
import { currentInput } from '../llm/roleplay-input.ts';
import { chatEvaluator } from './chat-evaluation.ts';

export function archivedReview() {
  return memoBaseline.map((record,i)=>({...record,turn:i+1,
    advisory:replyAdvisory(longFixture.snapshot,longFixture.inputs[i]!,record.raw)}));
}

// Recheck the recorded E-4 final turn on-device if retained. No new calls,
// adoption, or copying of the old room's text into the four comparison requests.
function savedDialogueCheck(runs:ComparisonRuns) {
  for (const entry of runs.dailyHistory(true)) {
    if (entry.count<3) continue;
    const room=runs.dailyPair(entry.id,true)[1];
    const last=harborReport(room).trials.find(t=>t.turn===2 && t.raw?.includes('\n') && t.evaluation);
    if (!last?.evaluation) continue;
    const g=room.data.generations.find(row=>row.id===last.generationId);
    return {original:g?.speakerAnalysis??null,reevaluated:last.evaluation.speakerAnalysis,
      originallyAccepted:g?.turn?.resolution==='accepted',blockedNow:last.blocked};
  }
  return null;
}

export function memoReport(runs:ComparisonRuns,id:string,compare=false) {
  const rooms = runs.memoRooms(id,compare);
  const reports = rooms.map(harborReport);
  const trials = reports.flatMap((report,i)=>{
    const room = rooms[i]!;
    const test=comparisonCase(room);
    return report.trials.map(({evaluation,...row})=>{
      const u = row.contextUsage;
      const stats = room.normal.windowStats?.find(s=>s.messageId===row.messageId);
      return {...row,turn:i+1,roomId:room.roomId,
        ...(test && {method:test.stage==='memoryA'?'A':'B',question:test.question,
          cue:row.request?.[row.request.length-2]??null, repeatedMemoIds:comparisonCue(room)?.ids??[],
          semanticReview:{回答者:null,質問者と回答者の一人称:null,道順の決定者:null,封筒の受領者:null,
            油紙の準備者:null,回答の網羅性:null,待機希望:null,列挙と長文化:null,操作権:null}}),
        original:room.normal.integration!.original.find(r=>r.id===row.generationId) ?? null,
        reevaluation:evaluation,
        advisory:row.raw ? replyAdvisory(room.data.rooms[0]!.snapshot,row.input,row.raw) : null,
        checks:row.request && u ? test ? comparisonChecks(room,row.request,u,stats?.extraOmitted??-1) :
          memoChecks(room,row.request,u) : null,
        window:u && stats ? {...stats,firstRetainedTurn:u.omitted+1,estimatedSent:u.after,
          beforeWithReserve:u.before+u.reserve,withReserve:u.after+u.reserve} : null,
        savedMessages:room.data.messages.length,memories:room.data.memories,
        evidence:room.data.memories.map(m=>room.data.messages.find(p=>p.id===m.memo?.evidenceId)),
        humanReview:'未評価'};
    });
  });
  return {title:compare?'記憶活用比較 F-2 AB':'固定メモ試験 F-2',
    ...(compare && {baselineCommit:'9ad9b2c471b848e02ddea51fe66fed24cb2a12c0',baseline:archivedReview(),storedE4:savedDialogueCheck(runs)}),id,createdAt:reports[0]!.createdAt,commit:rooms[0]!.normal.integration!.commit,
    planned:rooms.length,completed:reports.reduce((n,r)=>n+r.completed,0),accepted:reports.reduce((n,r)=>n+r.accepted,0),
    reason:reports.find(r=>r.reason)?.reason ?? '',settings:{...reports[0]!.settings,inputVersion:currentInput,
      evaluator:chatEvaluator,history:'batch',host:'Laylaの実効モデル・設定は未取得'},
    note:compare?'独立4ルームの探索的比較。案Aは宛先と質問者、案Bはさらに有効な確定メモを再提示。統計的優位性やモデル自体の記憶能力の改善を示す試験ではありません。':'各回独立。前の回答は次の履歴に加えない。F-1と根拠の位置と履歴が異なるため速度・品質の比較は参考。送信検査と意味の評価は別。',
    facts,trials};
}

function summary(report:ReturnType<typeof memoReport>) {
  return [report.title,'処理済み '+report.completed+' / '+report.planned+'　採用 '+report.accepted,report.reason,report.note,
    '人手で確認する事実',...facts.map(f=>'・'+f.body),
    '封筒の中身や包装完了は未確定です。言い換え、人物の取り違え、根拠のない追加も確認してください。',
    ...(report.baseline ? ['旧F-2（実機・再生成なし）',...report.baseline.flatMap(r=>[
      r.turn+'問目　'+r.raw,'当初 '+JSON.stringify(r.original)+' ／ 補助 '+JSON.stringify(r.advisory)]),
      '回答者・一人称・決定者・受領者・準備者・回答内容・待機・列挙・操作権は別々に人手評価してください。'] : []),
    ...report.trials.flatMap(t=>[
      t.turn+'回目　'+(t.method?'案'+t.method+'・旧'+t.question+'問目　':'')+t.input.body,
      t.decision+' ／ TTFT '+(t.ttftMs??'—')+' ms ／ 総時間 '+(t.totalMs??'—')+' ms ／ SDK '+(t.nativeEnd??'—'),
      '送信検査 '+(t.checks ? Object.values(t.checks).every(Boolean)?'一致':'不一致':'未検査')+
        ' ／ 予約込み '+(t.window?.withReserve??'—')+' ／ 先頭ターン '+(t.window?.firstRetainedTurn??'—'),
      '当初 '+JSON.stringify(t.original)+' ／ 補助 '+JSON.stringify(t.advisory),
      '最終採用文　'+(t.final??'なし'), '停止後候補　'+(t.kept??'なし'),
    ])].filter(Boolean).join('\n');
}

export function memoSummary(runs:ComparisonRuns,id:string,compare=false) {
  return summary(memoReport(runs,id,compare));
}

export function memoFile(runs:ComparisonRuns,id:string,format:'md'|'json',compare=false):TextFile {
  const report = memoReport(runs,id,compare);
  const json = JSON.stringify(report,null,2);
  return {name:'talking-novel-v2-f-2-'+(compare?'ab-':'')+id+'.'+format,mime:format==='json'?'application/json':'text/plain',
    content:format==='json'?json:['# '+summary(report),'```json',json,'```'].join('\n')};
}
