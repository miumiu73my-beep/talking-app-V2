import { createRoomSnapshot } from '../core/domain/snapshot.ts';
import { fixedRoleplay } from '../llm/roleplay-prompt.ts';
import { currentInput, roleplayInput } from '../llm/roleplay-input.ts';
import { normalOptions } from './chat-generation.ts';
import type { ComparisonRuns, HarborRun } from './comparison-runs.ts';
import { harborReport } from './harbor-report.ts';
import { assessment } from './harbor-trial.ts';
import type { TextFile } from './ports/text-export.ts';
import { auNotes, commonNotes, registration } from './settings-fixture.ts';
import type { SettingsStage } from './settings-fixture.ts';

const same = (a:unknown,b:unknown) => JSON.stringify(a) === JSON.stringify(b);
function stageReport(room:HarborRun, stage:SettingsStage) {
  const report = harborReport(room);
  const {worlds,scenarios,characters,variants,casts,rooms,episodes,messages} = room.data;
  const {snapshot,name} = rooms[0]!;
  const {world,scenario,profiles} = registration(stage);
  const rich = stage === 'standard';
  const roles = rich ? ['user-only','ai-main','ai-sub'] : ['user-only','ai-main'];
  const fields = (record:object,expected:object) => Object.entries(expected).every(([key,value])=>
    same(Reflect.get(record,key),value));
  const registrationChecks = {
    profiles:characters.length===profiles.length && profiles.every((p,i)=>fields(characters[i]!.profile,p)),
    world:fields(worlds[0]!,world), scenario:fields(scenarios[0]!,{...scenario,worldId:worlds[0]!.id}),
    defaultRoom:name===scenario.name && !episodes.length && snapshot.episode===null && rooms[0]!.defaultThought==='P2',
    cast:snapshot.cast.length===roles.length && roles.every((role,i)=>snapshot.cast[i]?.control===role &&
      snapshot.cast[i]?.characterId===characters[i]?.id),
    au:rich ? variants.length===1 && snapshot.cast[1]?.variantId===variants[0]?.id &&
      snapshot.cast[1]?.profile.notes===auNotes : !variants.length,
    snapshot:same(snapshot,createRoomSnapshot(room.data,room.scenarioId,null)),
  };
  const fixed = Object.values(fixedRoleplay(snapshot,'headings','natural',normalOptions.promptVersion)).filter(Boolean).join('\n\n');
  const values = [world.name,world.description,scenario.name,scenario.premise,scenario.starting.state,
    ...profiles.flatMap((p,i)=>[p.name,rich && i===1 ? auNotes : p.notes,p.voice,p.firstPerson,p.dialogueSamples])].filter(Boolean);
  const trials = report.trials.map(({evaluation,...t})=>{
    const previous = report.trials[t.turn-2];
    const input = messages.find(m=>m.id===t.messageId)!;
    const expected = previous ? [previous.request?.[previous.request.length-1], ...(previous.final ?
      [{role:'assistant',content:previous.final}] : [])] : [];
    const system = t.request?.[0]?.content ?? '';
    const history = t.request?.slice(1,-1) ?? [];
    const checks = t.request && {
      fixedAndCast:t.request[0]?.role==='system' && system===fixed,
      settingsSent:values.every(v=>system.includes(v)) && (!rich || !system.includes(commonNotes)),
      latestInput:t.request[t.request.length-1]?.content===roleplayInput(snapshot,input,currentInput),
      retainedHistory:history.length===expected.length && history.every((m,i)=>
        m.role===expected[i]?.role && m.content===expected[i]?.content),
    };
    const target = snapshot.cast[t.turn]!;
    const items = t.generationId ? assessment(room,t.turn-1,t.generationId).items : [];
    const speech = items.flatMap(({part})=>{
      if (part.kind!=='dialogue') return [];
      const profile = snapshot.cast.find(c=>c.characterId===part.speakerId)?.profile;
      return [{speaker:profile?.name ?? null,text:part.text,expectedVoice:profile?.voice || null,
        expectedPronoun:profile?.firstPerson || null,pronouns:part.text.match(/私|僕|俺|わたし|ぼく/gu) ?? [],
        endings:part.text.match(/です|ます|だよ|だね|だぞ/gu) ?? []}];
    });
    return {...t,original:room.normal.integration!.original.find(x=>x.id===t.generationId) ?? null,
      reevaluation:evaluation,checks,expectedSpeaker:target.profile.name,speech,
      speakerMatch:t.request && !!speech.length && speech.every(s=>s.speaker===target.profile.name) &&
        (!rich || evaluation?.requiredSpeaker===true),
      colorMention:previous && t.final ? t.final.includes('紺色') : null};
  });
  return {stage,roomId:room.roomId,completed:report.completed,accepted:report.accepted,reason:report.reason,
    registrationChecks,registered:{worlds,scenarios,characters,variants,casts},snapshot,trials};
}

export function settingsReport(runs:ComparisonRuns,id:string) {
  const [first,second] = runs.dailyPair(id,true);
  const minimal = stageReport(first,'minimal');
  const standard = stageReport(second,'standard');
  return {title:'設定機能総合試験 E-4',id,createdAt:first.data.rooms[0]!.createdAt,commit:first.normal.integration!.commit,
    referenceModel:'HauhauCS版 Qwen3.5-9B Q4_K_M',host:'端末側のモデル・サンプラーは取得不可',
    settings:harborReport(first).settings,planned:3,completed:minimal.completed+standard.completed,
    accepted:minimal.accepted+standard.accepted,minimal,standard,
    review:'口調・一人称の自然さ、箱の色と澪の提案の想起は原文と採用文で確認。語句の抽出は参考。画面操作は別検査。'};
}

function summary(r:ReturnType<typeof settingsReport>) {
  const lines = [r.title+'　処理済み '+r.completed+' / 3　採用 '+r.accepted+'　履歴除外 '+(r.completed-r.accepted),
    '基準 '+r.referenceModel+'（'+r.host+'）',r.settings.promptVersion+' ／ '+r.settings.stopVersion+' ／ P2'];
  for (const stage of [r.minimal,r.standard]) {
    const failed = Object.entries(stage.registrationChecks).filter(([,ok])=>!ok).map(([key])=>key);
    lines.push((stage.stage==='minimal'?'最小設定':'通常設定')+'　'+(failed.length?'登録要確認 '+failed.join('、'):'登録確認済み')+'　'+stage.reason);
    for (const t of stage.trials) {
      const checks = t.checks && Object.entries(t.checks).filter(([,ok])=>!ok).map(([key])=>key);
      lines.push(t.turn+'回目　'+t.decision+' ／ '+(!checks?'未送信':checks.length?'送信要確認 '+checks.join('、'):'設定・履歴一致')+
        ' ／ '+t.expectedSpeaker+(t.speakerMatch?'の台詞を確認':'の台詞を要確認')+
        ' ／ TTFT '+(t.ttftMs ?? '—')+' ms ／ 総時間 '+(t.totalMs ?? '—')+' ms',
        [t.original?.control && '原文に操作権違反',t.control && '候補に操作権違反',t.error,...t.warnings.map(w=>w.reason)].filter(Boolean).join('、'),
        t.final ?? t.raw ?? '');
    }
  }
  return [...lines,r.review].filter(Boolean).join('\n');
}

export function settingsSummary(runs:ComparisonRuns,id:string) {
  return summary(settingsReport(runs,id));
}

export function settingsFile(runs:ComparisonRuns,id:string,format:'md'|'json'):TextFile {
  const report = settingsReport(runs,id);
  const json = JSON.stringify(report,null,2);
  const content = format==='json' ? json : ['# '+report.title,summary(report),'## 登録・送信・原文・判定・保存の全記録','```json\n'+json+'\n```'].join('\n\n');
  return {name:'talking-novel-v2-e-4-'+id+'.'+format,content,mime:format==='json'?'application/json':'text/plain'};
}
