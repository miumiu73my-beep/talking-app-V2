import { array, boolean, integer, nullable, object, oneOf, string } from '../core/domain/schema.ts';
import type { Rule, Shape } from '../core/domain/schema.ts';
import { generationMetric } from '../diagnostics/metrics.ts';
import type { GenerationReport } from './generate.ts';

const positive: Rule<number> = (x): x is number => integer(x) && x > 0;
const finite: Rule<number> = (x): x is number => typeof x === 'number' && Number.isFinite(x);
const signedInteger: Rule<number> = (x): x is number => Number.isSafeInteger(x);
const duration: Rule<number> = (x): x is number => finite(x) && x >= 0;
const technical: Rule<string> = (x): x is string => string(x) &&
  !/\d(?:[ -]?\d){9}|[a-f0-9]{8}-[a-f0-9]{4}-|[a-f0-9]{24}/i.test(x) &&
  /^[A-Za-z0-9][A-Za-z0-9._+ -]{0,95}$/.test(x);
export const version: Rule<string> = (x): x is string => string(x) && /^v?\d{1,4}(?:\.\d{1,6}){0,4}(?:[-+][a-zA-Z0-9.]{1,12})?$/.test(x);
export const hostRule = object({
  model: nullable(technical), quantization: nullable(technical), hostContext: nullable(positive),
  temperature: nullable(duration), topK: nullable(integer), topP: nullable(duration), minP: nullable(duration),
  repeatPenalty: nullable(duration), dryMultiplier: nullable(duration), maxTokens: nullable(positive), seed: nullable(signedInteger),
  device: nullable(technical), os: nullable(technical), layla: nullable(version),
  laylaSource: nullable(oneOf('SDK', '手動')),
});
export type Host = Shape<typeof hostRule>;
export function emptyHost(): Host {
  return { model: null, quantization: null, hostContext: null, temperature: null, topK: null,
    topP: null, minP: null, repeatPenalty: null, dryMultiplier: null, maxTokens: null, seed: null,
    device: null, os: null, layla: null, laylaSource: null };
}
export const fields = {
  model: 'モデル', quantization: '量子化', hostContext: 'Layla文脈長', temperature: 'Temperature',
  topK: 'Top K', topP: 'Top P', minP: 'Min P', repeatPenalty: 'Repeat penalty', dryMultiplier: 'DRY multiplier',
  maxTokens: '最大出力トークン', seed: 'Seed', device: '端末機種', os: 'OSと版', layla: 'Layla版',
} satisfies Record<Exclude<keyof Host, 'laylaSource'>, string>;

export const measurement = object({
  ttftMs: nullable(duration), totalMs: nullable(duration), firstEventMs: nullable(duration),
  charsPerSecond: nullable(duration), tokensPerSecond: nullable(duration),
  exactInputTokens: nullable(integer), exactOutputTokens: nullable(integer),
  error: nullable(oneOf('timeout', 'context-changed', 'generation-error')),
  identified: nullable(boolean), sdkFinish: nullable(oneOf('stop', 'tool_calls')),
});
export function measure(event: GenerationReport): Shape<typeof measurement> {
  const m = generationMetric({ outcome: event.outcome, request: event.generation.request, prior: event.prior,
    output: event.generation.raw, timing: event.timing, exactTokens: event.exactTokens });
  const error = event.generation.error;
  return { error: error === 'timeout' || error === 'context-changed' || error === 'generation-error' ? error : null,
    ttftMs: m.ttftMs, totalMs: m.totalMs, firstEventMs: m.firstEventMs,
    charsPerSecond: m.charsPerSecond, tokensPerSecond: m.tokensPerSecond,
    exactInputTokens: m.exactInputTokens, exactOutputTokens: m.exactOutputTokens,
    identified: event.comparison?.identified ?? null, sdkFinish: event.sdkFinish ?? null };
}
export const writes = array(duration);

export const criteria = ['日本語の自然さ', 'キャラクターの口調', '役割の遵守', '心理・情景描写の適切さ', '冗長性の少なさ', '総合的な好み'];
const ref = object({ batch: integer, step: integer });
export const ratingRule = object({ a: ref, b: ref, choices: array(oneOf('A', 'B', 'tie', 'skip')) });
export type Rating = Shape<typeof ratingRule>;
