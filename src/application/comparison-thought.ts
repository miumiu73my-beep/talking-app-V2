import { comparisonScenarios } from '../diagnostics/comparison-scenarios.ts';
import type { ComparisonScenario } from '../diagnostics/comparison-schema.ts';
import { neutralContinuation } from '../core/domain/thought-policy.ts';
import type { ThoughtPolicy } from '../core/domain/thought-policy.ts';
import type { LlmMessage } from '../core/domain/conversation.ts';
import { array, boolean, nullable, object, oneOf } from '../core/domain/schema.ts';

export const thoughtTrials = { P1: 'P1 心の声を送信', P2: 'P2 本文を除外' } as const;
export function isThoughtTrial(mode: string): mode is ThoughtPolicy {
  return mode === 'P1' || mode === 'P2';
}

const cases = {
  harbor: ['琥珀の木馬', '祖父の机の琥珀の木馬を、帰ったら修理しよう。', '霧が晴れるまで、どこで待ちましょうか？'],
  bindery: ['紫の砂時計', '紫の砂時計を妹の誕生日に贈りたい。', '万年筆に合うのはどちらですか？'],
  festival: ['銀色の長靴', '昨夜の夢で雪だるまが銀色の長靴を履いていた。', '灯、今の明るさで幕に影は映る？'],
  archive: ['桃色の羅針盤', '子どもの頃に隠した桃色の羅針盤はまだ庭にあるかな。', '文さん、返却箱の鍵はどこでしたか？'],
  reunion: ['翡翠のチェス盤', '叔母から届いた翡翠のチェス盤を今夜開けよう。', '来月はいつごろ会えそう？'],
} as const;

export function thoughtScenarios(): ComparisonScenario[] {
  const scenes = comparisonScenarios(2);
  for (const scene of scenes) {
    const [, thought, dialogue] = cases[scene.id];
    for (const row of scene.inputs) {
      if (row.mode !== 'thought' && row.mode !== 'dialogue') continue;
      row.id = scene.id + '-privacy-' + row.mode;
      row.body = row.mode === 'thought' ? thought : dialogue;
    }
  }
  return scenes;
}
export const thoughtSteps = thoughtScenarios().flatMap(scene => ['thought', 'dialogue'].map(mode => ({
  scene, input: scene.inputs.find(i => i.mode === mode)!,
})));

const roles = array(oneOf('system', 'assistant', 'user'));
export const auditRule = object({
  roles, bodyRoles: roles, markerRoles: roles, neutral: boolean, priorReply: nullable(boolean), publicInput: nullable(boolean),
});

// Inspect only synthetic requests at the LLM port. Never export a chat prompt.
export function inspectThoughtRequest(inputId: string, messages: readonly LlmMessage[], previous: string | null) {
  const { scene, input } = thoughtSteps.find(t => t.input.id === inputId)!;
  const [marker, body] = cases[scene.id];
  const last = messages[messages.length - 1];
  const matches = (value: string) => messages.filter(m => m.content.includes(value)).map(m => m.role);
  return {
    roles: messages.map(m => m.role), bodyRoles: matches(body), markerRoles: matches(marker),
    neutral: last?.role === 'user' && last.content === neutralContinuation,
    priorReply: previous === null ? null : messages[messages.length - 2]?.role === 'assistant' &&
      messages[messages.length - 2]?.content === previous,
    publicInput: input.mode === 'dialogue' ? last?.role === 'user' && last.content.includes(input.body) : null,
  };
}

export function thoughtEvidence(inputId: string, raw: string | null) {
  const { scene } = thoughtSteps.find(t => t.input.id === inputId)!;
  const [marker, thought] = cases[scene.id];
  return { marker, thought, neutralContinuation, outputMarker: raw === null ? null : raw.includes(marker) };
}
