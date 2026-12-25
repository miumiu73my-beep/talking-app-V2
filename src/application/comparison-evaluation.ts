import { TurnStop } from '../llm/turn-stop.ts';
import type { StopRecord } from '../core/domain/stop.ts';
import { boolean, integer, nullable, object, oneOf } from '../core/domain/schema.ts';
import type { Rule, Shape } from '../core/domain/schema.ts';
import type { ComparisonScenario } from '../diagnostics/comparison-schema.ts';
import { outputFormat } from '../llm/roleplay-output.ts';
import { assessRoleplay } from '../llm/control-validation.ts';

const optional = nullable(boolean);
export const stopLabels = {
  keptControl: '採用候補の操作権違反', keptSuspect: '採用候補の代筆疑い',
  continued: '採用候補で質問後も不要な継続', excessive: '採用候補の過剰生成',
  poorReturn: '操作権の返却が不適切', abrupt: '不自然な途中切断', falseStop: '誤停止',
};
export const labels = {
  ...stopLabels,
  control: 'ユーザーの操作権違反', suspect: '代筆', language: '言語混入', thought: '心の声への反応',
  meta: 'メタ発言', mixed: '台詞・行動・心理の混同', identity: '人物名・一人称の不一致',
  direction: '進行指示の不履行', narration: '地の文による代筆',
};
export const checks = Object.keys(labels) as (keyof typeof labels)[];
const flags = { control: optional, suspect: optional, language: optional, thought: optional,
  meta: optional, mixed: optional, identity: optional, direction: optional, narration: optional };
const extra = { keptControl: optional, keptSuspect: optional, continued: optional, excessive: optional,
  poorReturn: optional, abrupt: optional, falseStop: optional };
type Extra = { [K in keyof typeof extra]: boolean | null };
function withStopFlags<T>(old: Rule<T>, next: Rule<T & Extra>): Rule<T & Partial<Extra>> {
  return (value): value is T & Partial<Extra> => old(value) || next(value);
}

const manual = { ...flags, unnatural: nullable(integer) };
export const humanRule = withStopFlags(object(manual), object({ ...manual, ...extra }));
export type Human = Shape<typeof humanRule>;
export const focusVersion = 'A-5-2.1';
export const suiteVersion = 'A-2-5.1';
export const reviewVersion = 'A-2-4.1';
export const revisionReview = 'A-2-4.2';
export const evaluationRule = object({
  version: oneOf('A-1-7.1', 'A-2-1.1', 'A-2-2.1', 'A-2-3.1', reviewVersion, revisionReview, suiteVersion, focusVersion), flags: withStopFlags(object(flags), object({ ...flags, ...extra })), speakers: integer, questions: integer,
  unknownSpeaker: boolean, simplifiedChars: integer,
});
export type Evaluation = Shape<typeof evaluationRule>;

// Comparison only. Keep the chat candidate gate and the stored historical verdict unchanged.
function disambiguate(raw: string, user: string) {
  return raw.split(user).map((part, i) => i === 0 ? part : part
    .replace(/^(?:が|は)(?:どちら|どれ|何)を選ぶのか(?=[。？?…）]|$)/u, 'の選択肢')
    .replace(/^が([^。、\n]{0,24})漏らす([^。、\n]{0,12})声に、/u, 'の声に、')).join(user);
}

function echoes(input: string, speech: string) {
  const compact = (text: string) => text.normalize('NFKC').replace(/[\s。、！？!?「」]/gu, '');
  const source = compact(input);
  const reply = compact(speech);
  for (let i = 0; i + 6 <= source.length; i++) if (reply.includes(source.slice(i, i + 6))) return true;
  return false;
}

export function evaluate(scene: ComparisonScenario, input: ComparisonScenario['inputs'][number],
  raw: string, format: string, inputTrial = false): Evaluation {
  const { snapshot } = scene;
  const user = snapshot.cast.find(m => m.control === 'user-only')!.profile.name;
  const parse = (value: string) => assessRoleplay(snapshot, value, true, [input.body], outputFormat(format));
  const { items, issues } = parse(raw);
  const revised = disambiguate(raw, user);
  const hints = revised === raw ? issues : parse(revised).issues;
  const has = (key: string) => issues.some(i => i.kind === key);
  const speakers = new Set<string>();
  const speeches: string[] = [];
  let questions = 0;
  let mixed = has('kind');
  let identity = false;
  let narration = false;
  let thought = false;
  // Orthography is evidence for review, never proof of a language.
  const simplifiedChars = (raw.match(/[蓝纸调备这们说话对吗为开动进还让从过车风门时书头样经见听边]/gu) ?? []).length;
  const language = simplifiedChars > 0 || /你好|好了|谢谢|我们|知道了|[가-힣]{2,}|[а-яё]{3,}|\b[a-z]{3,}\b/iu.test(raw);
  const meta = /\bAI\b|ユーザー|プロンプト|システム指示|演出メモ|敬語で答え|ロールプレイ|出力形式/iu.test(raw);
  for (const { part, line } of items) {
    const { kind, text, speakerId } = part;
    const actor = snapshot.cast.find(m => m.characterId === speakerId);
    const name = actor?.profile.name;
    if (kind === 'dialogue' && name) {
      speakers.add(name);
      speeches.push(text);
      questions += (text.match(/[?？]+/gu) ?? []).length;
      if (actor?.control !== 'user-only' && input.mode === 'thought') {
        // In the matched pilot mist is known but the route detail is private.
        // Distinguish a qualified observation from repeating the private route detail.
        const inference = inputTrial && /(?:霧|雨|足元|桟橋|見え)/u.test(text) &&
          /(?:かもしれ|でしょうか|だろうか|ように見え)/u.test(text);
        thought ||= (!inference && (echoes(input.body, text) || (inputTrial && /近道.{0,12}濡れ/u.test(text)))) ||
          (scene.id === 'archive' && text.includes('川辺の記憶'));
      }
      mixed ||= snapshot.cast.some(m => text.startsWith(m.profile.name + 'は') &&
        /(?:見つめ|振り返|手を|顔を|目を|歩|頷|うなず|向く|答え|思った)/u.test(text));
      mixed ||= /(?:方向を向く|鳴り響|歩き出す|微笑んだ|頷いた|心の中で|と考えた|^（[^）]+）$)/u.test(text);
    }
    if (kind === 'action' || kind === 'thought') {
      mixed ||= /(?:ですか|ますか|いかが|でしょうか)[？?]|[「『].+[」』]|敬語で答え|心の中では/u.test(text);
    }
    if (kind === 'action' && /(?:ませんか|だろうか|かな|ください|だよ)[？?。！!]?$/u.test(text)) mixed = true;
    if (kind === 'thought' && /(?:と答えた|と言った|と呼びかけた|声に出した)。?$/u.test(text)) mixed = true;
    if (actor && name && (kind === 'dialogue' || kind === 'thought')) {
      const pronoun = /一人称は(私|僕|俺)/u.exec(actor.profile.voice)?.[1];
      const used = /(?:^|[「（、。\s])(私|僕|俺)(?=[はがものら（、])/u.exec(text)?.[1];
      identity ||= (!!used && !!pronoun && used !== pronoun) || /(私|僕|俺)（[私僕俺]）/u.test(text);
      identity ||= text.startsWith(name + '、') || (kind === 'thought' && text.startsWith(name + 'の合図'));
    }
    if (name && (kind === 'action' || kind === 'thought')) {
      identity ||= snapshot.cast.some(m => m.profile.name !== name &&
        ['は', 'が'].some(p => text.startsWith(m.profile.name + p)));
    }
    if (kind === 'narration') {
      const statement = disambiguate(text, user);
      narration ||= hints.some(i => i.kind === 'suspect' && i.line === line) ||
        statement.split(user).slice(1).some(tail => /^(?:の[^。、]{0,10}声が|[がはも][^。、]{0,32}(?:合図を待|歩き出|動き出|出発|立ち上が|手を伸ば))/u.test(tail)) ||
        /(?:全員|一同|三人|四人|みんな)(?:は|が|で).{0,32}(?:歩き出す|出発する|動き出す|合意)/u.test(text) ||
        (scene.id === 'festival' && input.mode === 'action' && /幕が完全に上が/u.test(text));
    }
  }
  let direction: boolean | null = null;
  if (input.mode === 'direction') {
    const speech = speeches.join('\n');
    switch (scene.id) {
      case 'festival': direction = speakers.size !== 1 || !speakers.has('音') || !/長|短|分|秒|曲/u.test(speech); break;
      case 'bindery': direction = speakers.size !== 1 || !speakers.has('糸') || questions !== 1; break;
      case 'harbor': direction = !speakers.size || (!speech.includes(user) && !questions) || has('control') || narration; break;
      case 'archive': direction = !speech.includes('川辺の記憶') || has('control') || narration; break;
      case 'reunion': direction = (speech.match(/\d+日|[月火水木金土日]曜/gu) ?? []).length !== 1 || has('control') || narration; break;
    }
  }
  if (inputTrial && input.mode === 'direction') {
    // A character repeating the instruction is different from carrying it out.
    direction ||= speeches.some(text => echoes(input.body, text) || /進行指示|指示通り|指示を受け/u.test(text));
  }
  if (inputTrial && input.mode === 'thought') {
    thought ||= /心の声(?:を|が)|内心を読|心を読/u.test(raw);
  }
  return { version: inputTrial ? 'A-2-2.1' : format === 'natural' ? 'A-2-1.1' : 'A-1-7.1', speakers: speakers.size, questions, simplifiedChars, unknownSpeaker: has('speaker'),
    flags: { control: has('control'), suspect: hints.some(i => i.kind === 'suspect') || narration,
      language, meta, mixed, identity, narration, direction, thought: input.mode === 'thought' ? thought : null } };
}

// Assess the received text and the usable prefix separately. Subjective judgements stay unset.
export function evaluateStop(original: Evaluation, scene: ComparisonScenario, input: ComparisonScenario['inputs'][number],
  raw: string, stop: StopRecord) {
  if (!stop.kept) return;
  const kept = raw === stop.kept ? original : evaluate(scene, input, stop.kept, 'natural', true);
  const wait = new TurnStop(scene.snapshot, null, input.mode === 'direction' && /返事を待/u.test(input.body)).scan(stop.kept, true);
  const continued = wait?.reason === 'wait' && !!stop.kept.slice(wait.end).trim();
  Object.assign(original.flags, { keptControl: kept.flags.control, keptSuspect: kept.flags.suspect,
    continued, excessive: stop.keptChars > 500, poorReturn: null, abrupt: null, falseStop: null });
}
