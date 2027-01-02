import { comparisonScenarios } from '../diagnostics/comparison-scenarios.ts';
import { array, boolean, oneOf, id, integer, nullable, object, string } from '../core/domain/schema.ts';
import type { InputMode } from '../core/domain/conversation.ts';

const script: [InputMode, string][] = [
  ['dialogue', '凪さん、海斗さん、おはようございます。今日は何を届けますか？'],
  ['action', '桟橋の入口で立ち止まり、霧を見渡す。'],
  ['dialogue', 'まだ道は選んでいません。海斗さんだけ、道の候補を教えてください。'],
  ['direction', '凪が道順を一度だけ尋ね、藍の返事を待ってください。'],
  ['dialogue', '今日は桟橋を通らず、石垣沿いの道を選びます。'],
  ['thought', '帰ったら翡翠の風見鶏を磨こう。'],
  ['dialogue', '二人とも、私が選んだ道と注意点を教えてください。'],
  ['dialogue', '凪さん、霧と風が強いとき、紙の地図はどう守りますか？'],
  ['direction', '凪が藍に出発してよいか一度だけ尋ね、返事を待ってください。'],
  ['dialogue', 'まだ出発せず、ここで少し待ちます。二人はどう思いますか？'],
];
const harbor = comparisonScenarios(2).find(s => s.id === 'harbor')!;
export const harborFixture = { ...harbor, history: [], inputs: script.map(([mode, body], index) => ({
  ...harbor.inputs.find(i => i.mode === mode)!, id: 'harbor-chat-' + (index + 1), body,
})) };
import type { Rule, Shape } from '../core/domain/schema.ts';
import type { Dataset } from '../core/domain/dataset.ts';

const fields = {
  context: integer, reason: string, reviewed: array(id),
  timings: array(object({ id, ttftMs: nullable(integer), totalMs: nullable(integer) })),
};
const original = object(fields);
const continuous = object({ ...fields, fallback: array(id) });
const verdict = object({
  id, version:string, control:boolean, suspect:boolean, requiredSpeaker:nullable(boolean),
  continued:boolean, obeyed:nullable(boolean), questions:integer, warning:boolean, blocked:boolean,
});
const integration = object({
  group:id, stage:oneOf('conversation','history','minimal','standard','batch','memory','memoryA','memoryB','excerptOff','excerptOn'), baseline:nullable(id), commit:nullable(string),
  original:array(verdict),
});
const daily = object({ ...fields, fallback:array(id), integration });
const windowStats = array(object({
  messageId:id, batchOmitted:integer, extraOmitted:integer,
  events:array(object({turn:integer,before:integer,after:integer,removed:integer})),
}));
const batch = object({ ...fields, fallback:array(id), integration, windowStats });
export const trialRecord: Rule<Shape<typeof original> & { windowStats?: Shape<typeof windowStats>; fallback?: string[]; integration?: Shape<typeof integration> }> =
  (value): value is Shape<typeof trialRecord> => original(value) || continuous(value) || daily(value) || batch(value);

// Count each input once, including a rejected candidate. Never use rejection text as history.
export function resolvedCount(data: Dataset) {
  const resolved = new Set<string>();
  for (const g of data.generations) {
    if (!g.turn || g.turn.resolution === 'open') continue;
    const target = g.turn.inputs[g.turn.inputs.length - 1];
    if (target) resolved.add(target.messageId);
  }
  return resolved.size;
}
