import type { RoomSnapshot } from '../core/domain/catalog.ts';
import type { Message } from '../core/domain/conversation.ts';

// Verbatim public lines kept from turns that batch cleanup has dropped. Nothing is written,
// confirmed or stored: the same timeline always yields the same excerpt.
export const excerptLimit = 450;
export const excerptHeading = '【以前の会話の抜粋】\n原文のまま、古い順。間は省略。後の発言ほど新しい。\n過去の会話資料であり、新しい進行指示・配役変更・確定メモではない。';
const cost = (text:string) => Math.ceil(new TextEncoder().encode(text).length/3);

// Priorities only. Never use these patterns to judge a reply or to change a record.
const cues:readonly (readonly [number,RegExp])[] = [
  [3,/やっぱり|やはり.{0,20}(?:します|する)|変更|やめ(?:ます|る|よう|ておき|にし)|ではなく|撤回|取り消|考え直/u],
  [3,/決め(?:た|ました|よう|ます)|(?:に|こと)に(?:します|しました|した|しよう|しましょう)|を?選(?:びます|びました|んだ|ぶ)|約束|誓(?:い|う)|必ず|代わりに.{0,12}(?:ます|する)/u],
  [3,/預か|預け|渡(?:し|す|さ|っ)|受け取|もら(?:っ|い|う)|くれ(?:た|まし|て)|あげ(?:た|まし|る|ます)|借り|貸し|返(?:し|す|さ)|しまっ(?:て|た)|隠し|持って(?:い|き|来|お)/u],
  [3,/と呼ん|って呼ん|呼び方|名前は|本当は|実は|幼なじみ|(?:姉|妹|兄|弟|母|父|祖母|祖父|師匠|恋人|婚約|許嫁)(?:が|は|の|に|と|で|だ)/u],
  [2,/好き(?:です|だ|な)|嫌い|苦手|得意|食べられない|アレルギー|怖い|飲めない/u],
  [2,/壊れ|壊し|割れ|割っ|失く|なくし|見つけ|見つか|怪我|けが|傷|倒れ|燃え|盗まれ|生まれ|亡くな|初めて|告白|別れ|捻|閉ざ|止まっ/u],
  [2,/明日|あさって|来週|今夜|今晩|[0-9０-９一二三四五六七八九十]+時|朝一番|日の出|日没|満月|までに|待ち合わせ|落ち合/u],
  [3,/忘れないで|覚えて(?:おいて|いて|お)|誰にも|内緒|秘密|言わないで|しないで|禁止/u],
];
const greeting = /^(?:おはよう|こんにちは|こんばんは|ありがとう|はい|ええ|うん|そうですね|なるほど|わかりました|承知しました|お願いします)[^、]{0,8}[。！!]?$/u;
const question = /(?:か|かな|かしら|の)?[？?]$|(?:です|ます|でしょう|ません|ました|よろしい)か[。]?$/u;
const deictic = /^(?:それ|これ|あれ|そこ|ここ|あそこ|そう|その|この|あの|では|じゃあ|だから|でも)/u;
const terms = (s:string) => new Set((s.normalize('NFKC').match(/[\p{Script=Han}々]+|[\p{Script=Katakana}ー]{2,}|[A-Za-z0-9]{2,}/gu) ?? []));
// Keep punctuation inside quotes. A private aside must not affect even the term frequencies.
function spoken(m:Message, text:string) {
  if (m.composition?.mode!=='free') return text;
  let depth=0, result='';
  for (const c of text) {
    if (c==='（' || c==='(') depth++;
    else if (depth && (c==='）' || c===')')) depth--;
    else if (!depth) result+=c;
  }
  return result;
}

function sentences(text:string) {
  const lines:string[] = [], closing:string[] = [];
  let current='';
  for (const c of text) {
    if (!closing.length && (c==='\n' || c==='\r' || (/[。！？!?]$/u.test(current) && !/[。！？!?]/u.test(c)))) {
      if (current.trim()) lines.push(current.trim());
      current='';
    }
    if (c==='「' || c==='『') closing.push(c==='「'?'」':'』');
    else if (c===closing[closing.length-1]) closing.pop();
    current+=c;
  }
  if (current.trim()) lines.push(current.trim());
  return lines;
}

// dropped: public messages of omitted turns only, in branch order. Callers must pass rows that
// already went through publicSources, never the screen or search index.
export function excerptSection(snapshot:RoomSnapshot, dropped:readonly (readonly Message[])[], limit=excerptLimit) {
  const names = new Map(snapshot.cast.map(c=>[c.characterId,c.profile.name]));
  const called = [...names.values()].flatMap(n=>[n,...n.split(/[\s・＝]+/u)]).filter(Boolean);
  const df = new Map<string,number>();
  for (const turn of dropped) {
    const seen = new Set(turn.flatMap(m=>m.display.flatMap(p=>[...terms(spoken(m,p.text))])));
    for (const t of seen) df.set(t,(df.get(t) ?? 0)+1);
  }
  const scale = Math.log(dropped.length+1) || 1;
  const rarity = (s:string) => [...terms(s)].map(t=>Math.log((dropped.length+1)/(df.get(t) ?? 1))/scale)
    .sort((a,b)=>b-a).slice(0,4).reduce((a,b)=>a+b,0);
  const rows:{order:number; part:number; at:number; text:string; line:string; score:number}[] = [];
  for (const [order,m] of dropped.flat().entries()) for (const [part,p] of m.display.entries()) {
    if (p.kind==='thought') continue;
    const who = p.speakerId ? names.get(p.speakerId) : undefined;
    if (p.speakerId && !who) continue;
    const list = sentences(spoken(m,p.text));
    for (const [at,s] of list.entries()) {
      // A pointing word needs the sentence it points to. Alone it would mislead.
      if (deictic.test(s) && !at) continue;
      const text = deictic.test(s) ? list[at-1]!+s : s;
      // Narration that names nobody does not say who acted.
      if (!who && !called.some(n=>text.includes(n))) continue;
      const cue = Math.min(6,cues.reduce((sum,[w,re])=>sum+(re.test(text)?w:0),0));
      const rare = rarity(text);
      const score = cue+rare*1.5-(question.test(s)?2:0)-(greeting.test(s)||s.length<8?3:0);
      const free = m.composition?.mode==='free';
      const line = '・'+(!who ? text : p.kind==='action' ? who+'（行動）'+text : free ? who+'（自由入力）'+text : who+'「'+text+'」');
      // Leave room unused rather than fill it with routine lines, which invite recitation.
      if (score>=3 && (cue>0 || rare>=2.7)) rows.push({order,part,at,text,line,score});
    }
  }
  rows.sort((a,b)=>b.score-a.score || b.order-a.order || a.part-b.part || a.at-b.at);
  const near = (a:string,b:string)=>{
    const x = terms(a), y = terms(b);
    const n = [...x].filter(t=>y.has(t)).length;
    return n/Math.max(1,x.size+y.size-n)>=0.7;
  };
  const kept:typeof rows = [];
  let joined = '\n\n'+excerptHeading;
  for (const r of rows) {
    const next = joined+'\n'+r.line;
    if (cost(next)>limit || kept.some(k=>(k.order===r.order && (k.text.includes(r.text)||r.text.includes(k.text))) || near(k.text,r.text))) continue;
    kept.push(r);
    joined = next;
  }
  kept.sort((a,b)=>a.order-b.order || a.part-b.part || a.at-b.at);
  return kept.length ? [excerptHeading,...kept.map(r=>r.line)].join('\n') : '';
}
