import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { aiCanControl } from '../core/domain/cast-rules.ts';
import { normalizeLabel } from '../core/domain/speaker-codes.ts';
import { dialogueNames } from './natural-dialogue.ts';
import { parseRoleplay } from './roleplay-output.ts';
import { speechLabels } from './speech-labels.ts';

type Input = {mode:string; body:string; actorId:string|null};
const unquote = (s:string)=>s.replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"/gu,'引用');

// A leading vocative is not an exclusive order. Do not turn topic mentions,
// competing aliases, quoted speech or the first of several names into orders.
export function addressees(snapshot:RoomSnapshot,input:Input) {
  if (input.mode!=='dialogue') return null;
  const actors=snapshot.cast.filter(m=>aiCanControl(m.control));
  const names=dialogueNames(snapshot);
  const labels=speechLabels(snapshot);
  const normalized=normalizeLabel(input.body);
  const command=/^([^、,。!?「」]+?)(?:だけ|のみ)(?:が|で)?(?:答え|話し|教え|説明|発言|返事|回答)/u.exec(normalized);
  const parts=command ? [command[1]!+'だけ',''] : normalized.split(/[、,]/u).map(s=>s.trim());
  if (parts.length<2) return null;
  const ids:string[]=[];
  let exclusive=false;
  if (/^(二人とも|ふたりとも|お二人とも)$/u.test(parts[0]!)) {
    if (actors.length!==2) return null;
    ids.push(...actors.map(m=>m.characterId));
  } else {
    for (const clause of parts.slice(0,-1)) {
      const name=clause.replace(/(?:だけ|のみ)$/u,'');
      if (!labels.has(name)) {
        if (/(?:さん|くん|君|ちゃん|様|先生|先輩|殿|だけ|のみ)$/u.test(clause)) return null;
        break;
      }
      if (labels.get(name)!==false) return null;
      const id=names.speakers.get(name) ?? names.speakers.get(name.replace(/(?:さん|くん|君|ちゃん|様|さま|先生|先輩|殿)$/u,''));
      if (!id || !actors.some(m=>m.characterId===id) || ids.includes(id)) return null;
      ids.push(id);
      exclusive ||= name!==clause;
    }
  }
  if (!ids.length || (exclusive && ids.length!==1)) return null;
  const targets=ids.map(id=>actors.find(a=>a.characterId===id)!);
  if (targets.some(m=>names.speakers.get(normalizeLabel(m.profile.name))!==m.characterId)) return null;
  return {kind:exclusive?'exclusive':ids.length===1?'single':'multiple',targets};
}

const pronouns=(s:string)=>[...unquote(s).matchAll(/(?:^|さっき|[、。！？!?\s])(私|僕|俺|わたし|ぼく|おれ)(?=は|が|の|も|に|を)/gu)].map(m=>m[1]!);
export function replyAdvisory(snapshot:RoomSnapshot,input:Input,raw:string) {
  const target=addressees(snapshot,input);
  const parsed=parseRoleplay(snapshot,raw,true,3);
  const speaker=(id:string|null)=>snapshot.cast.find(m=>m.characterId===id)?.profile;
  const dialogue=parsed.items.filter(r=>r.part.kind==='dialogue');
  const detected=dialogue.map(({part})=>{
    const profile=speaker(part.speakerId);
    const expected=profile?.firstPerson?.trim() || profile?.voice.match(/一人称は(私|僕|俺|わたし|ぼく|おれ)[。、]/u)?.[1] || null;
    const observed=pronouns(part.text);
    return {name:profile?.name,expected,observed,mismatch:!!expected && observed.some(p=>p!==expected)};
  });
  const ids=new Set(dialogue.map(r=>r.part.speakerId));
  const match=!target || parsed.issues.length || !ids.size ? null :
    target.targets.every(m=>ids.has(m.characterId)) && (target.kind!=='exclusive' || ids.size===1);
  const text=dialogue.map(r=>unquote(r.part.text)).join('\n');
  const proposalQuestions=(text.match(/ましょうか(?=[。！？!?…\s]|$)/gu)??[]).length;
  const waitRequested=input.mode!=='thought' && /(?:出発せず|出発しない|待ちます|待ってください|待ちたい)/u.test(unquote(input.body));
  const departureProposed=/(?:出発し|進み|行き|向かい)ましょうか|出発しようか/u.test(text);
  const notes:string[]=[];
  if (match===false) notes.push('宛先と回答者が一致しない');
  if (detected.some(d=>d.mismatch)) notes.push('設定と一人称の不一致候補');
  if (waitRequested && departureProposed) notes.push('待機希望に対して進行を提案');
  return {version:'F-2補助',address:target?.kind??null,expected:target?.targets.map(m=>m.profile.name)??[],
    questioner:speaker(input.actorId)?.name??null,inputPronouns:input.mode==='dialogue'?pronouns(input.body):[],
    speakers:detected,match,proposalQuestions,waitRequested,departureProposed,
    controlViolation:dialogue.some(r=>snapshot.cast.some(m=>m.control==='user-only' && m.characterId===r.part.speakerId)),
    notes,characters:Array.from(raw).length,enumerationHint:text.split('、').length>10};
}
