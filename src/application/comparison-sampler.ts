import { emptyHost } from './comparison-record.ts';
import type { Host } from './comparison-record.ts';

export const samplers = { A: '重点 A', B: '重点 B', C: '重点 C' } as const;
export type Sampler = keyof typeof samplers;
export function isSampler(value: string): value is Sampler {
  return value === 'A' || value === 'B' || value === 'C';
}

// Frozen reference values for reporting only. Never passed to the model bridge.
export function samplerHost(key: Sampler): Host {
  return {
    ...emptyHost(),
    model: 'Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-Q4_K_M.gguf', quantization: 'Q4_K_M',
    temperature: 0.82, dynamicRange: key === 'C' ? 0 : 0.5, topP: 1, topK: 40, minP: 0.1,
    hostContext: 16384, repeatPenalty: 1.03, dryMultiplier: key === 'B' ? 0 : 0.8, dryBase: 1.75,
    dryAllowed: 2, repeatLastN: 512, dryRange: 1024, nThreads: 0, nBatch: 64, maxTokens: -1,
  };
}

export function samplerChanges(from: Sampler, to: Sampler) {
  const before = samplerHost(from);
  const after = samplerHost(to);
  return [
    before.dryMultiplier !== after.dryMultiplier && 'DRY multiplier → ' + after.dryMultiplier,
    before.dynamicRange !== after.dynamicRange && '動的温度範囲 → ' + after.dynamicRange,
  ].filter(Boolean).join(' ／ ') || '変更なし';
}

export const focusInputs = [
  { scenario: 'harbor', version: 2, input: 'harbor-dialogue' },
  { scenario: 'harbor', version: 2, input: 'harbor-free' },
  { scenario: 'bindery', version: 1, input: 'bindery-action' },
  { scenario: 'festival', version: 1, input: 'festival-free' },
] as const;
