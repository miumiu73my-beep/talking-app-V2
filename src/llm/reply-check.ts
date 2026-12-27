import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { aiCanControl } from '../core/domain/cast-rules.ts';
import { normalizeLabel } from '../core/domain/speaker-codes.ts';
import { dialogueNames } from './natural-dialogue.ts';
import type { ParsedOutput } from './roleplay-output.ts';

const questionEnd = /(?:ですか|ますか|ましたか|ませんか|でしょうか|でしたか|いいか|よいか|いいの|どうする|どちらにする|どっちにする|だろうか|なのか|だい|いかが|どうかな)$/u;
const rhetorical = /(?:だろう|でしょうね|ものか|わけが|じゃないか|ありえ|かなあ?$|かしら|まさか|なんて|はずが|でしょうよ|独り言|自問)/u;
const permission = /(?:ても|でも|て|で)(?:よろしいでしょうか|いいですか|よいですか|いいでしょうか)|ど(?:ちら|っち|の道|れ).{0,40}(?:しますか|選びますか|にする|がいい)|選んでください|決めてください/u;
const request = /(?:選んで|決めて|教えて|答えて|合図して|聞かせて)(?:ください|下さい|くれる|ね)?$|(?:返事|返答|判断|選択|合図|反応)を(?:お願い|待ちます)/u;
const progress = /(?:向かい|出発し|進み|行き|歩き|始め|決め|乗り|移動し)ましょう|出発し(?:よう|ます|た)|行こう|進もう|向かおう|歩き出|進み始め|進みます|進んだ|進んで|先に行く|先頭を歩きます|出発です|向かいます|行きます|出よう|向かった|到着し|決まり|決定|決めた|にしよう|にします[ねよ]?$|返事を待たず|出発だ|ついてきて/u;
const holding = /(?:出発|進み|移動|歩き出|行き)(?:しない|せず|しません|ません|たくない)|(?:ずに|ず|ないで)待/u;
const supplement = /^(?:ちなみに|なお|補足|念のため|というのも|例えば|ただし|ゆっくり|急がなくて|お返事|返事を|教えてください|お待ち|お答え|待ちます)|(?:です|ます|だよ|から|ので|ですね|だね|待つ|待った|待っている)$/u;
const honorific = /^(?:さん|君|くん|ちゃん|様|さま|先生|先輩|殿)?/u;

export function audience(snapshot: RoomSnapshot, wait = false) {
  const users: string[] = [], actors: string[] = [];
  for (const [name,id] of dialogueNames(snapshot).speakers) {
    const role = snapshot.cast.find(m => m.characterId === id)?.control;
    if (role === 'user-only') users.push(name);
    if (aiCanControl(role)) actors.push(name);
  }
  return { users, actors, direct:wait || snapshot.cast.filter(m=>aiCanControl(m.control)).length === 1 };
}

export function onlySpeaker(snapshot: RoomSnapshot, input: string) {
  const ids = new Set<string>();
  const normalized = normalizeLabel(input);
  const clauses = normalized.split(/[。!?、,\n]/u).map(c=>c.trim());
  for (const [name,id] of dialogueNames(snapshot).speakers) {
    if (!snapshot.cast.some(m=>m.characterId === id && aiCanControl(m.control))) continue;
    for (const clause of clauses) {
      if (!clause.startsWith(name)) continue;
      const tail = clause.slice(name.length).replace(honorific,'');
      const exclusive = /^(?:一人|ひとり)?(?:だけ|のみ)(.*)$/u.exec(tail);
      if (!exclusive) continue;
      const rest = exclusive[1]!;
      if ((!rest && /教え|答え|お願|話し|質問|発言|返事|回答|聞かせ|説明|聞きたい|どう思|[?]/u.test(normalized)) ||
          /^(?:が|で|に)?(?:お?答|返事|返答|回答|話|教|お願|発言|説明|尋ね|質問)/u.test(rest) ||
          /^(?:が|で).{1,40}(?:答え|教えて|話して|説明して)ください$/u.test(rest)) ids.add(id);
    }
  }
  return ids.size === 1 ? [...ids][0] : undefined;
}

type Audience = ReturnType<typeof audience>;
type Address = 'user' | 'actor' | 'other' | 'unknown';
function address(sentence: string, cast: Audience): Address {
  const parts = sentence.split(/[、,]/u).map(s=>s.trim());
  const mentions = (name:string) => parts.some(s => s.startsWith(name) &&
    /^(?:$|\s|は|なら|にお願い)/u.test(s.slice(name.length).replace(honorific,'')));
  if (cast.actors.some(mentions)) return 'actor';
  if (cast.users.some(name => sentence.startsWith(name) &&
      /^(?:は|が)(?:今|いま)?(?:どこに(?:い|居)|どちらに(?:い|居)|何をして|いつ来|いつ戻)/u.test(sentence.slice(name.length).replace(honorific,'')))) return 'other';
  return cast.users.some(mentions) ? 'user' : 'unknown';
}

// Work on completed speech only. A quote inside a question is not a new question.
export function inspectSpeech(body: string, cast: Audience, waiting = false) {
  const sentences = normalizeLabel(body).replace(/「[^」]*」|『[^』]*』|\([^)]*\)/gu,'引用')
    .match(/[^。!?\n]+[。!?]*/gu) ?? [];
  const alreadyWaiting = waiting;
  let target: Address = 'unknown';
  let questions = 0, userQuestions = 0, continued = false, otherQuestions = 0, rhetoricalQuestions = 0;
  for (const sentence of sentences) {
    const text = sentence.replace(/[。!?…]+$/u,'').trim();
    if (!text) continue;
    const named = address(text,cast);
    if (named !== 'unknown') target = named;
    const call = [...cast.users,...cast.actors].some(n=>text.startsWith(n) && !text.slice(n.length).replace(honorific,''));
    const question = !call && (sentence.includes('?') || questionEnd.test(text));
    const aside = rhetorical.test(text);
    const addressed = target === 'user' || (target === 'unknown' && (permission.test(text) ||
      cast.direct && /どう|どちら|どこ|何|大丈夫|いいです|よろしい|ください|お願い|教えて|選び|決め|ませんか|ますか|準備|いかが/u.test(text)));
    const asksUser = cast.users.length > 0 && addressed && !aside &&
      (question || request.test(text));
    if (waiting && (question || (!holding.test(text) && (progress.test(text) ||
        (alreadyWaiting && !supplement.test(text)))))) continued = true;
    if (question) {
      questions++;
      if (aside) rhetoricalQuestions++;
      else if (asksUser) userQuestions++;
      else if (target === 'actor') otherQuestions++;
    }
    waiting ||= asksUser;
  }
  return { waiting, questions, userQuestions, otherQuestions, rhetoricalQuestions, continued };
}

export function replyCheck(snapshot: RoomSnapshot, items: ParsedOutput['items'], wait: boolean) {
  const cast = audience(snapshot, wait);
  let waiting = false, line = 0, questions = 0, userQuestions = 0, otherQuestions = 0, rhetoricalQuestions = 0;
  for (const row of items) {
    if (row.part.kind !== 'dialogue') {
      if (waiting && !line && !holding.test(row.part.text) && progress.test(row.part.text)) line = row.line;
      continue;
    }
    if (!cast.actors.length || !aiCanControl(snapshot.cast.find(m=>m.characterId===row.part.speakerId)?.control)) continue;
    const speech = inspectSpeech(row.part.text,cast,waiting);
    if (speech.continued && !line) line = row.line;
    waiting = speech.waiting;
    questions += speech.questions;
    userQuestions += speech.userQuestions;
    otherQuestions += speech.otherQuestions;
    rhetoricalQuestions += speech.rhetoricalQuestions;
  }
  return { waiting, questions, userQuestions, otherQuestions, rhetoricalQuestions, continued:!!line, line };
}
