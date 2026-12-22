import { array, boolean, id, instant, integer, nullable, object, oneOf, string, text } from '../core/domain/schema.ts';
import type { Shape } from '../core/domain/schema.ts';
import { buildInfo } from '../core/build-info.ts';
import { defaultContext } from '../llm/context-budget.ts';
import type { ComparisonScenario } from '../diagnostics/comparison-schema.ts';
import { emptyHost, hostRule, v4Host, legacyHost, measurement, writes } from './comparison-record.ts';
import type { Host } from './comparison-record.ts';
import { evaluationRule, humanRule } from './comparison-evaluation.ts';
import { focusInputs, isSampler, samplers, samplerHost } from './comparison-sampler.ts';

declare const __BUILD_SHA__: string | null;
export const modes = { single: '単発', quick: '簡易', standard: '標準', detailed: '詳細', ...samplers } as const;
export type Mode = keyof typeof modes;
export const counts = { single: 1, quick: 3, standard: 25, detailed: 125, A: 8, B: 8, C: 8 } as const;
export const conditions = Object.freeze({
  protocol: 'A-2-0-1.1', promptVersion: 'R11', inputVersion: 'R11', stopVersion: 'R11',
  commit: typeof __BUILD_SHA__ === 'string' ? __BUILD_SHA__ : null, app: buildInfo.version, sdk: buildInfo.sdkVersion,
  format: 'number', preset: 'standard', context: defaultContext,
});
const step = object({ roomId: id, inputId: id, repetition: integer });
const resultFields = {
  generationId: nullable(id), raw: string, issues: array(text),
  outcome: oneOf('completed', 'failed', 'stopped', 'interrupted', 'timeout', 'budget'),
};
const measured = { ...resultFields, metrics: nullable(measurement), saves: writes };
const result = object({ ...measured, evaluation: nullable(evaluationRule), human: nullable(humanRule), first: nullable(boolean) });
const settings = { protocol: text, app: text, sdk: text, format: text, preset: text, context: integer };
const common = {
  id, createdAt: instant, mode: oneOf('single', 'quick', 'standard', 'detailed'),
  steps: array(step), state: oneOf('ready', 'paused', 'completed', 'ended'),
};
export const oldBatch = object({ ...common, settings: object(settings), results: array(object(resultFields)) });
export const v3Batch = object({ ...common, settings: object({ ...settings, commit: nullable(text) }),
  host: legacyHost, results: array(object(measured)) });
const current = { ...common, settings: object({ ...settings, commit: nullable(text),
    promptVersion: nullable(text), inputVersion: nullable(text), stopVersion: nullable(text) }),
  results: array(result) };
export const v4Batch = object({ ...current, host: v4Host });
export const batchRule = object({ ...current, mode: oneOf('single', 'quick', 'standard', 'detailed', 'A', 'B', 'C'),
  host: hostRule });
export type Batch = Shape<typeof batchRule>;
export type TrialResult = Shape<typeof result>;
export type Attempt = Omit<TrialResult, 'human' | 'evaluation' | 'first'>;
type Room = { roomId: string; scenarioId: string; scenarioVersion: number; inputs: ComparisonScenario['inputs'] };

export function makeBatch(mode: Mode, rooms: Room[], inputId: string, host: Host = emptyHost()): Batch {
  const steps: Batch['steps'] = [];
  const singleRoom = mode === 'quick' || mode === 'single';
  const repetitions = isSampler(mode) ? 2 : mode === 'detailed' ? 5 : mode === 'quick' ? 3 : 1;
  for (let repetition = 1; repetition <= repetitions; repetition++) {
    for (const room of rooms) {
      for (const input of room.inputs) {
        if (isSampler(mode) && !focusInputs.some(f => f.input === input.id)) continue;
        if (!singleRoom || input.id === inputId) steps.push({ roomId: room.roomId, inputId: input.id, repetition });
      }
    }
  }
  if (steps.length !== counts[mode]) throw new Error('試験条件が不正です。');
  return { id: crypto.randomUUID(), createdAt: new Date().toISOString(), mode, host, settings: { ...conditions },
    steps, results: [], state: 'ready' };
}

export function validatePlans(plans: Batch[], rooms: Room[]) {
  const lookup = new Map(rooms.map(room => [room.roomId, room]));
  const owners = new Map<string, string>();
  if (new Set(plans.map(row => row.id)).size !== plans.length) throw new Error('Duplicate comparison plan');
  for (const plan of plans) {
    if (plan.steps.length !== counts[plan.mode] || plan.results.length > plan.steps.length ||
        (plan.state === 'completed') !== (plan.results.length === plan.steps.length)) throw new Error('Invalid trial count');
    if (isSampler(plan.mode)) {
      const expected = samplerHost(plan.mode);
      if (plan.host.laylaSource === 'SDK' && plan.host.layla) {
        expected.layla = plan.host.layla;
        expected.laylaSource = 'SDK';
      }
      if (plan.settings.context !== 8192 || (Object.keys(expected) as (keyof Host)[]).some(k => expected[k] !== plan.host[k])) {
        throw new Error('重点試験の記録条件が一致しません。');
      }
      plan.steps.forEach((step, i) => {
        const target = focusInputs[i % focusInputs.length]!;
        const room = lookup.get(step.roomId);
        if (step.inputId !== target.input || room?.scenarioId !== target.scenario || room.scenarioVersion !== target.version ||
            step.repetition !== Math.floor(i / focusInputs.length) + 1) throw new Error('重点試験の入力が一致しません。');
      });
    }
    for (const step of plan.steps) {
      const room = lookup.get(step.roomId);
      if (!room?.inputs.some(row => row.id === step.inputId) || !step.repetition ||
          (owners.has(step.roomId) && owners.get(step.roomId) !== plan.id)) throw new Error('Invalid comparison step');
      owners.set(step.roomId, plan.id);
    }
  }
}
