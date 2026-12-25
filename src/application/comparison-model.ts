import { finalTrials, isFinalTrial } from './comparison-final.ts';
import { boolean, instant, integer, nullable, object, oneOf, string } from '../core/domain/schema.ts';
import type { Rule, Shape } from '../core/domain/schema.ts';

export const quantizationTrials = { Q0: 'Q0 Q4_K_M', Q1: 'Q1 Q6_K' } as const;
export function isQuantizationTrial(mode: string): mode is keyof typeof quantizationTrials {
  return mode === 'Q0' || mode === 'Q1';
}
export const modelTrials = { ...finalTrials, ...quantizationTrials, M0: 'M0 HauhauCS', M1: 'M1 lmstudio-community' } as const;
export type ModelTrial = keyof typeof modelTrials;
export function isModelTrial(mode: string): mode is ModelTrial {
  return isFinalTrial(mode) || isQuantizationTrial(mode) || mode === 'M0' || mode === 'M1';
}

const hauhau = 'Qwen3.5-9B-Uncensored-HauhauCS-Aggressive';
const distribution = 'https://huggingface.co/HauhauCS/' + hauhau;
const q6 = hauhau + '-Q6_K.gguf';
export const modelFiles = {
  F10: q6, G0: q6, G1: q6, G0D: q6, G1D: q6, C20: q6,
  Q0: hauhau + '-Q4_K_M.gguf',
  Q1: q6,
  M0: hauhau + '-Q4_K_M.gguf',
  M1: 'Qwen3.5-9B-Q4_K_M.gguf',
} as const;
export const modelSources = {
  F10: distribution, G0: distribution, G1: distribution, G0D: distribution, G1D: distribution, C20: distribution,
  Q0: distribution, Q1: distribution,
  M0: 'HauhauCS（入手元未確認）',
  M1: 'https://huggingface.co/lmstudio-community/Qwen3.5-9B-GGUF',
};
export const modelEvents = {
  confirmed: '本体のモデルと設定を手動照合',
  load: 'モデル読込失敗',
  memory: 'メモリ不足',
  heat: '著しい発熱',
  crash: '異常終了',
  unstable: '連続生成が不安定',
  stable: '安定して完走（手動確認）',
};
export const thinkingLabels = { unknown: '未確認', off: 'オフ表示', on: 'オン表示' };

// Only technical identifiers, never device paths, prompts or reasoning text.
const identifier: Rule<string> = (v): v is string => string(v) && /^[\w][\w.+-]{0,95}$/.test(v);
const repository: Rule<string> = (v): v is string => string(v) && /^[\w.-]{1,64}\/[\w.-]{1,96}$/.test(v);
const digest: Rule<string> = (v): v is string => string(v) && /^[a-f0-9]{64}$/i.test(v);
export const modelCheck = object({
  file: oneOf(modelFiles.M0, modelFiles.M1, modelFiles.Q1), thinking: oneOf('unknown', 'off', 'on'),
  revision: nullable(identifier), sha256: nullable(digest), template: nullable(identifier), source: nullable(repository),
});
export type ModelCheck = Shape<typeof modelCheck>;
export const modelEvent = object({ after: integer, at: instant,
  kind: oneOf('confirmed', 'load', 'memory', 'heat', 'crash', 'unstable', 'stable'), check: nullable(modelCheck) });
export type ModelEvent = Shape<typeof modelEvent>;
export const modelReview = object({
  comfortable: nullable(boolean), consistent: nullable(boolean), history: nullable(boolean), visibleThinking: nullable(boolean),
});
export type ModelReview = Shape<typeof modelReview>;
export const reviewLabels = {
  comfortable: '会話が快適', consistent: '口調・個性が人物に合う', history: '長期履歴の情報を正しく参照',
  visibleThinking: '受信原文にThinkingの出力あり',
};
export const modelObservation = object({ reasoningDelta: nullable(boolean), review: nullable(modelReview) });
