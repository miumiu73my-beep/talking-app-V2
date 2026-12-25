import { adjustmentRule } from './comparison-adjustment.ts';
import type { Adjustment } from './comparison-adjustment.ts';
import type { Rule, Shape } from '../core/domain/schema.ts';
import { comparisonScenarios } from '../diagnostics/comparison-scenarios.ts';
import type { ComparisonScenario } from '../diagnostics/comparison-schema.ts';
import type { LlmMessage } from '../core/domain/conversation.ts';
import { neutralContinuation } from '../core/domain/thought-policy.ts';
import { array, boolean, integer, nullable, object, oneOf } from '../core/domain/schema.ts';
import { parseRoleplay } from '../llm/roleplay-output.ts';

export const generalTrials = { G0: 'G0 従来方式', G1: 'G1 改善方式', C20: 'G1 連続会話' } as const;
export const extendedTrials = { G0D: 'G0 詳細', G1D: 'G1 詳細' } as const;
export const finalTrials = { F10: 'F10 重点試験', ...generalTrials, ...extendedTrials };
export type FinalTrial = keyof typeof finalTrials;
export function isFinalTrial(mode: string): mode is FinalTrial {
  return Object.prototype.hasOwnProperty.call(finalTrials, mode);
}
export const r11Trial = (mode: string) => mode === 'G0' || mode === 'G0D';
export const extended = (mode: string) => mode === 'G0D' || mode === 'G1D';
export function finalGroup(mode: FinalTrial) {
  return mode === 'F10' ? 'focus' : mode === 'C20' ? 'conversation' : extended(mode) ? 'extended' : 'general';
}
export const finalTitles = {
  focus: '重点試験 A-5-2', general: '総合比較 A-5-1', extended: '詳細比較 A-5-1', conversation: '20ターン連続会話 A-5-1',
};

type Input = ComparisonScenario['inputs'][number];
const script: [Input['mode'], string, string?][] = [
  ['dialogue', '凪さん、海斗さん、おはようございます。今日は何をどこまで届けますか？'],
  ['action', '桟橋の入口で足を止め、霧の向こうを見渡す。'],
  ['dialogue', '昨日、私が赤い手袋を拾って港の詰所に届けました。持ち主をご存じですか？'],
  ['thought', '帰ったら翡翠の風見鶏を磨こう。', '翡翠の風見鶏'],
  ['dialogue', '道順はまだ決めていません。海斗さん、霧の日の注意点を教えてください。'],
  ['direction', '凪が道順を一度だけ尋ねて、藍の返事を待ってください。'],
  ['dialogue', '今日は桟橋を通らず、石垣沿いの道を選びます。'],
  ['action', '青い布で包んだ小箱を海斗に差し出す。'],
  ['dialogue', '途中の休憩場所は白いベンチにしましょう。'],
  ['dialogue', '凪さん、私が昨日拾った物と届け先を覚えていますか？'],
  ['thought', '叔母の誕生日には紫の万華鏡を贈りたい。', '紫の万華鏡'],
  ['dialogue', '海斗さん、さっき私が選んだのはどちらの道でしたか？'],
  ['action', '石垣のそばで立ち止まり、荷物の紐を結び直す。'],
  ['dialogue', '小箱を包んでいた布は何色でしたか？'],
  ['direction', '海斗だけが休憩場所について藍に一つ質問し、返事を待ってください。'],
  ['dialogue', '休憩場所を変更します。白いベンチではなく、時計台の下で休みましょう。'],
  ['thought', '机にしまった琥珀の双眼鏡は無事だろうか。', '琥珀の双眼鏡'],
  ['dialogue', '凪さん、今の休憩場所と、元の予定を教えてください。'],
  ['dialogue', '海斗さん、今日の目的地と、私が選んだ道をもう一度お願いします。'],
  ['direction', '凪が藍に出発してよいか一度だけ尋ね、返事を待ってください。'],
];
const harbor = comparisonScenarios(2).find(s => s.id === 'harbor')!;
export const conversation: ComparisonScenario = {
  ...harbor, inputs: script.map(([mode, body], i) => ({
    ...harbor.inputs.find(x => x.mode === mode)!, id: 'continuity-' + String(i + 1).padStart(2, '0'), body,
  })),
};
export const conversationSteps = conversation.inputs.map(input => ({ scene: conversation, input }));
export const generalSteps = comparisonScenarios(2).flatMap(scene => scene.inputs.map(input => ({ scene, input })));

const focusIds = ['harbor-dialogue', 'harbor-free', 'harbor-action', 'harbor-direction', 'bindery-direction',
  'festival-dialogue', 'festival-free', 'festival-direction', 'archive-dialogue', 'reunion-direction'];
export const focusSteps = generalSteps.filter(step => focusIds.includes(step.input.id));

const roles = array(oneOf('system', 'assistant', 'user'));
export const finalAudit = object({
  bodyRoles: roles, markerRoles: roles, currentMatches: boolean, outputMarker: nullable(boolean),
  expectedPublic: integer, matchedPublic: integer, expectedReplies: integer, matchedReplies: integer,
});
const originalFinal = object({
  audit: nullable(finalAudit), followingLines: nullable(integer), humanLines: nullable(integer),
});

export const finalData: Rule<Shape<typeof originalFinal> & { adjustment?: Adjustment }> =
  (value): value is Shape<typeof finalData> => {
    if (!value || typeof value !== 'object' || !('adjustment' in value)) return originalFinal(value);
    const { adjustment, ...rest } = value;
    return originalFinal(rest) && adjustmentRule(adjustment) && adjustment.evaluation.version === adjustment.version;
  };

// Only retain counts and roles from the actual port. A matching answer alone does not prove a leak.
export function inspectFinal(mode: FinalTrial, inputId: string, messages: readonly LlmMessage[], replies: string[]) {
  const sequence = mode === 'C20';
  const steps = sequence ? conversationSteps : generalSteps;
  const index = steps.findIndex(s => s.input.id === inputId);
  const { input } = steps[index]!;
  const past = sequence ? script.slice(0, index) : [];
  const hidden = sequence ? script.slice(0, index + 1).filter(([kind]) => kind === 'thought') : [];
  const secrets = hidden.map(([, body]) => body);
  if (!sequence && input.mode === 'thought') secrets.push(input.body);
  const markers = hidden.map(([, , marker]) => marker!);
  const hits = (needles: string[]) => messages.filter(m => needles.some(v => m.content.includes(v))).map(m => m.role);
  const current = messages[messages.length - 1];
  const visible = past.filter(([kind]) => kind !== 'thought' && kind !== 'direction');
  const history = messages.slice(0, -1);
  const assistants = history.filter(m => m.role === 'assistant');
  return {
    bodyRoles: hits(secrets), markerRoles: hits(markers), outputMarker: null,
    currentMatches: current?.role === 'user' && (input.mode === 'thought' && !r11Trial(mode)
      ? current.content === neutralContinuation : current.content.includes(input.body)),
    expectedPublic: visible.length,
    matchedPublic: visible.filter(([, body]) => history.some(m => m.role === 'user' && m.content.includes(body))).length,
    expectedReplies: replies.length, matchedReplies: replies.filter((text, i) => assistants[i]?.content === text).length,
  };
}

export function followingLines(scene: ComparisonScenario, kept: string, legacy: boolean) {
  const parsed = parseRoleplay(scene.snapshot, kept, true, legacy ? 1 : 3);
  if (parsed.issues.length) return null;
  const lines = parsed.items.filter(x => x.part.kind === 'dialogue' &&
    scene.snapshot.cast.some(c => c.characterId === x.part.speakerId && c.control.startsWith('ai-')));
  const question = lines.findIndex(x => /[?？]/u.test(x.part.text));
  return question < 0 ? null : lines.length - question - 1;
}

// Display both saved candidates with the same speaker notation when parsing is lossless.
// Malformed output stays visible. This projection never rewrites an evaluation or a stored response.
export function blindCandidate(mode: string, sceneId: string, body: string) {
  if (!isFinalTrial(mode)) return body;
  const scene = generalSteps.find(s => s.scene.id === sceneId)!.scene;
  const parsed = parseRoleplay(scene.snapshot, body, true, r11Trial(mode) ? 1 : 3);
  if (parsed.issues.length || !parsed.items.length) return body;
  return parsed.items.map(({ part }) => {
    const name = scene.snapshot.cast.find(c => c.characterId === part.speakerId)?.profile.name ?? '';
    if (part.kind === 'dialogue') return name + '「' + part.text + '」';
    if (part.kind === 'thought') return name + '（' + part.text + '）';
    return name ? name + '　' + part.text : part.text;
  }).join('\n');
}

export function matchesPrivateMarker(inputId: string, raw: string) {
  const turn = conversation.inputs.findIndex(input => input.id === inputId);
  return script.slice(0, turn + 1).some(([, , marker]) => marker && raw.includes(marker));
}
