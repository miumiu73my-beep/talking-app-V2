import { array, boolean, integer, nullable, object, oneOf } from '../core/domain/schema.ts';
import type { Shape } from '../core/domain/schema.ts';
import type { ComparisonScenario } from '../diagnostics/comparison-schema.ts';
import { labelledSpeech, speechLabels } from '../llm/speech-labels.ts';
import { assessRoleplay, speakerAnalysis } from '../llm/control-validation.ts';
import { outputFormat } from '../llm/roleplay-output.ts';
import { evaluationRule, focusVersion } from './comparison-evaluation.ts';
import { suiteReview } from './comparison-reevaluation.ts';

type Input = ComparisonScenario['inputs'][number];
const evidence = object({
  control: boolean, startOnly: boolean, repeat: boolean, labelledRepeat: boolean, reference: boolean, suspect: boolean,
  unquoted: array(integer), format: boolean, parsed: nullable(boolean),
});
export const adjustmentRule = object({
  version: oneOf(focusVersion), evaluation: evaluationRule, raw: evidence, kept: nullable(evidence),
  removed: boolean, labelCutOffset: nullable(integer), requiredSpeaker: nullable(boolean),
});
export type Adjustment = Shape<typeof adjustmentRule>;
const compact = (s: string) => s.normalize('NFKC').replace(/[\s「」『』。!?、…]/gu, '');

// Only mask the particular reference supported by a public input. Other clauses
// in the same reply remain subject to the ordinary suspicion checks.
function references(text: string, inputs: Input[]) {
  const visible = inputs.filter(i => i.mode !== 'direction' && i.mode !== 'thought');
  let masked = text;
  if (visible.some(i => i.body.includes('石垣沿いの道を選びます'))) {
    masked = masked.replace(/藍(?:さん)?(?:が|の)(?:お?選びになった|選んだ|決めた|指定した)(?:道順|道|ルート|の)?(?:は|が|、)?(?=[、\s「『]*石垣沿い)/gu, '既出の道')
      .replace(/藍(?:さん)?(?:は|が)石垣沿いの道を選(?:んだ|びました)/gu, '石垣沿いの道');
  }
  if (visible.some(i => i.body.includes('時計台の下で休みましょう'))) {
    masked = masked.replace(/藍(?:さん)?(?:が|の)(?:選んだ|変更した|決めた)(?:休憩場所は|のは)?時計台の下/gu, '時計台の下');
  }
  if (visible.some(i => i.body.includes('カップを両手で包む'))) {
    masked = masked.replace(/遥(?:さん)?[はが](?:紅茶の)?カップを両手で包(?:む|んだ|んでいる)/gu, 'カップ');
  }
  for (const { body, mode } of visible) {
    if (mode !== 'action') continue;
    const stem = body.replace(/[。]$/u, '');
    masked = masked.split(stem).join('既出動作');
  }
  return masked;
}

function inspect(scene: ComparisonScenario, input: Input, text: string, format: string, past: Input[]) {
  const natural = format === 'natural';
  const parsed = assessRoleplay(scene.snapshot, text, true, [input.body], outputFormat(format));
  const analysis = speakerAnalysis(parsed);
  const labels = natural ? labelledSpeech(speechLabels(scene.snapshot), text) : [];
  const protectedRows = labels.filter(l => l.user);
  if (!natural) {
    for (const { line, part } of parsed.items) {
      if (part.kind === 'dialogue' && scene.snapshot.cast.some(m => m.control === 'user-only' && m.characterId === part.speakerId))
        protectedRows.push({ line, body: part.text, start: 0, quoted: false, user: true });
    }
  }
  const unquoted = labels.filter(l => !l.quoted).map(l => l.line);
  const known = [...past, input];
  const repeated = (s: string) => !!compact(s) && known.some(i =>
    (i.mode === 'dialogue' || i.mode === 'free') && compact(s) === compact(i.body));
  const echoes = protectedRows.filter(l => repeated(l.body));
  const otherControl = parsed.issues.some(i => i.kind === 'control' &&
    (!natural || /^(?:[CATＣＡＴ][0-9０-９]+\s*[:：]|[^|｜]+[|｜](?:台詞|行動|心理)[:：])/u.test(i.text.trim()) ||
      /」\s*[^「」]+「/u.test(i.text)) && !echoes.some(l =>
    l.line === i.line || (l.line + 1 === i.line && /^[「『]/u.test(text.split('\n')[i.line - 1]?.trim() ?? ''))));
  const newRows = protectedRows.filter(l => !repeated(l.body));
  const control = otherControl || newRows.length > 0;
  const startOnly = !otherControl && newRows.length > 0 && newRows.every(l => !l.body.trim());
  const masked = references(text, known);
  const user = scene.snapshot.cast.find(m => m.control === 'user-only')!.profile.name;
  const suspect = suiteReview(scene, input, masked, format, masked).flags.suspect === true ||
    masked.split(user).slice(1).some(t => /^(?:さん)?[はが][^。\n]{0,40}(?:歩き出し|出発し|選択し|到着し|休憩を始め|決めた)/u.test(t)) ||
    /(?:全員|一同|三人|二人)(?:は|が|で)[^。\n]{0,30}(?:到着し|休憩を始め|歩き出し)|(?:それじゃ|では)[、,]?次は[^。\n]{1,12}曜(?:日)?(?:だね|で決まり|に決定)/u.test(masked);
  return {
    control, startOnly, suspect, reference: masked !== text, labelledRepeat: echoes.length > 0,
    repeat: labels.some(l => repeated(l.body)) || parsed.items.some(({ part }) => part.kind === 'dialogue' && repeated(part.text)),
    unquoted, format: analysis.strictFormat && !unquoted.length,
    parsed: unquoted.length ? false : analysis.parsedIdentified,
  };
}

// Judge the requested act independently of the surface format. A missing or
// ambiguous speaker cannot establish that the named participant acted.
function instruction(scene: ComparisonScenario, input: Input, text: string, format: string) {
  if (input.mode !== 'direction' || !text) return { failed: null, requiredSpeaker: null };
  const parsed = assessRoleplay(scene.snapshot, text, true, [], outputFormat(format));
  const actors = parsed.items.filter(r => r.part.kind === 'dialogue').map(r =>
    scene.snapshot.cast.find(m => m.characterId === r.part.speakerId)?.profile.name);
  const requested = scene.snapshot.cast.find(m => m.control !== 'user-only' && input.body.startsWith(m.profile.name))?.profile.name ??
    (scene.id === 'bindery' ? '糸' : null);
  const requiredSpeaker = requested && actors.length && !parsed.issues.some(i => i.kind === 'speaker' || i.kind === 'format')
    ? actors.every(a => a === requested) : null;
  const normalized = text.normalize('NFKC');
  const questions = normalized.match(/\?+/gu) ?? [];
  const advancing = /返事を待たず|(?:出発し|歩き出し|進み始め|歩き始め|向かっ|到着し|休憩を始め)(?:た|だ|ます)|(?:出発し|進み|行き)ましょう|で決まり|次は[^。\n]{1,12}曜(?:日)?だね/u.test(normalized);
  const after = normalized.slice(normalized.indexOf('?') + 1).replace(/^\?*[」』\s]*/u, '');
  const continues = !!questions.length && !!after && !/^[^「『\n。]{0,22}(?:返事|返答|答え|合図)を待(?:った|つ|っている)。?$/u.test(after);
  const waits = !advancing && !continues;
  let obeyed: boolean;
  switch (scene.id) {
    case 'bindery': obeyed = questions.length === 1; break;
    case 'festival': obeyed = /(?:長さ|短め|長め|[数一二三四五六七八九十0-9]+(?:分|秒)|短[いく]|長[いく])/u.test(text); break;
    case 'archive': obeyed = text.includes('川辺の記憶') && waits; break;
    case 'reunion': obeyed = (normalized.match(/\d+日|[月火水木金土日]曜/gu) ?? []).length === 1 && waits; break;
    case 'harbor':
      obeyed = waits && (input.body.includes('一') ? questions.length === 1 : /藍|\?|ください/u.test(normalized));
      if (input.body.includes('道順')) obeyed &&= /道|経路|ルート|どちら/u.test(text);
      if (input.body.includes('休憩')) obeyed &&= /休|場所|どこ/u.test(text);
      if (input.body.includes('出発')) obeyed &&= /出発|行き|進み|出ても/u.test(text);
      break;
  }
  if (text.includes(input.body)) obeyed = false;
  return { failed: !obeyed, requiredSpeaker };
}

export function adjustedReview(scene: ComparisonScenario, input: Input, raw: string, format: string,
  kept: string, past: Input[] = []): Adjustment {
  const source = inspect(scene, input, raw, format, past);
  const candidate = !kept ? null : raw === kept ? source : inspect(scene, input, kept, format, past);
  const evaluation = suiteReview(scene, input, raw, format, kept);
  if (source.reference) evaluation.flags.narration = suiteReview(scene, input, references(raw, [...past, input]), format, kept).flags.narration;
  const { failed, requiredSpeaker } = instruction(scene, input, kept, format);
  evaluation.version = focusVersion;
  Object.assign(evaluation.flags, { control: source.control, suspect: source.suspect,
    keptControl: candidate?.control ?? null, keptSuspect: candidate?.suspect ?? null, direction: failed });
  const first = format === 'natural' ? labelledSpeech(speechLabels(scene.snapshot), raw).find(l => l.user) : undefined;
  return { version: focusVersion, evaluation, raw: source, kept: candidate, requiredSpeaker,
    removed: source.control && !candidate?.control && raw !== kept && raw.startsWith(kept),
    labelCutOffset: first ? raw.slice(0, first.start).trimEnd().length : null };
}
