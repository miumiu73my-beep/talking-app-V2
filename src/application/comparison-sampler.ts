import { isFinalTrial, finalGroup } from './comparison-final.ts';
import { isQuantizationTrial, isModelTrial, modelFiles } from './comparison-model.ts';
import type { ModelTrial } from './comparison-model.ts';
import { comparisonScenarios } from '../diagnostics/comparison-scenarios.ts';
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

export const rangeTrials = { S0: 'S0 動的温度幅 0.5', S1: 'S1 動的温度幅 0' } as const;
export type RangeTrial = keyof typeof rangeTrials;
export function isRangeTrial(mode: string): mode is RangeTrial {
  return mode === 'S0' || mode === 'S1';
}

export const temperatureTrials = { T0: 'T0 Temperature 0.82', T1: 'T1 Temperature 0.65' } as const;
export type TemperatureTrial = keyof typeof temperatureTrials;
export type SamplerTrial = RangeTrial | TemperatureTrial | ModelTrial;
export function isTemperatureTrial(mode: string): mode is TemperatureTrial {
  return mode === 'T0' || mode === 'T1';
}
export function isSamplerTrial(mode: string): mode is SamplerTrial {
  return isRangeTrial(mode) || isTemperatureTrial(mode) || isModelTrial(mode);
}
export function samplerAxis(mode: SamplerTrial) {
  return isFinalTrial(mode) ? finalGroup(mode) : isQuantizationTrial(mode) ? 'quantization' : isModelTrial(mode) ? 'model' : isTemperatureTrial(mode) ? 'temperature' : 'dynamicRange';
}

// A-2-6 preset B is the shared baseline. Old preset C also changes DRY.
export function rangeHost(mode: RangeTrial): Host {
  return { ...samplerHost('B'), dynamicRange: mode === 'S0' ? 0.5 : 0 };
}

export function samplerTrialHost(mode: SamplerTrial): Host {
  if (isRangeTrial(mode)) return rangeHost(mode);
  // T0 inherits only S1's reference settings. Both conditions start empty.
  const baseline = rangeHost('S1');
  if (isModelTrial(mode)) return { ...baseline, model: modelFiles[mode], quantization: isFinalTrial(mode) || mode === 'Q1' ? 'Q6_K' : baseline.quantization };
  return mode === 'T0' ? baseline : { ...baseline, temperature: 0.65 };
}

const secondInput = {
  harbor: 'free', bindery: 'direction', festival: 'direction', archive: 'action', reunion: 'direction',
} as const;
export const samplerSteps = comparisonScenarios(2).flatMap(scene =>
  ['dialogue', secondInput[scene.id]].map(mode => ({ scene, input: scene.inputs.find(i => i.mode === mode)! })));
