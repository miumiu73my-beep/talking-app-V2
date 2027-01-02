import type { ComparisonRuns } from './comparison-runs.ts';
import type { TextFile } from './ports/text-export.ts';
import { harborReport } from './harbor-report.ts';
import { sentExcerpt } from './excerpt-check.ts';

export function excerptReport(runs:ComparisonRuns,id:string) {
  const rooms = runs.excerptPair(id).map(room=>{
    const base = harborReport(room);
    const meta = room.normal.integration!;
    const enabled = meta.stage==='excerptOn';
    const trials = base.trials.map(row=>{
      const excerpt = sentExcerpt(row.request);
      return {...row,excerpt,excerptCost:excerpt ? Math.ceil(new TextEncoder().encode('\n\n'+excerpt).length/3) : 0,
        characters:{raw:Array.from(row.raw??'').length,kept:Array.from(row.kept??'').length,final:Array.from(row.final??'').length},
        window:room.normal.windowStats?.find(s=>s.messageId===row.messageId) ?? null,
        original:meta.original.find(o=>o.id===row.generationId) ?? null,
        human:{抜粋の読み上げ:'未評価',入力3で道や封筒や油紙の再言及:'未評価',事実の正しい利用:'未評価',
          人物と持ち主の取り違え:'未評価',操作権:'未評価'}};
    });
    return {...base,title:enabled?'抜粋あり':'抜粋なし',settings:{...base.settings,excerpt:enabled},
      commit:meta.commit,trials};
  });
  return {title:'会話の抜粋の比較 F-3',planned:6,completed:rooms.reduce((n,r)=>n+r.completed,0),rooms};
}

function summary(r:ReturnType<typeof excerptReport>) {
  return [r.title+'　処理済み '+r.completed+' / 6',...r.rooms.flatMap(room=>[
    room.title+'　採用 '+room.accepted+' / '+room.completed+'　'+room.reason,
    ...room.trials.map(t=>t.turn+'回目　'+t.decision+' ／ 警告 '+t.warnings.length+'件 ／ TTFT '+(t.ttftMs??'—')+
      ' ms ／ 総時間 '+(t.totalMs??'—')+' ms ／ 送信概算 '+(t.contextUsage?.after??'—')+
      ' ／ 抜粋 '+t.excerptCost+' ／ 一括省略 '+(t.window?.batchOmitted??'—')+' ／ SDK '+(t.nativeEnd??'—')),
  ]),'人手評価は未評価。読み上げ、入力3の再言及、事実、人物・持ち主、操作権を全文で確認してください。'].join('\n');
}
export function excerptSummary(runs:ComparisonRuns,id:string) {
  return summary(excerptReport(runs,id));
}
export function excerptFile(runs:ComparisonRuns,id:string,format:'md'|'json'):TextFile {
  const report = excerptReport(runs,id);
  const json = JSON.stringify(report,null,2);
  return {name:'talking-novel-v2-f-3-'+id+'.'+format,mime:format==='json'?'application/json':'text/plain',
    content:format==='json'?json:['# '+summary(report),'','```json',json,'```'].join('\n')};
}
