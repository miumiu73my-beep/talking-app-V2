import { focusSteps, conversationSteps, generalSteps, extended, isFinalTrial, r11Trial, finalGroup, finalData, finalAudit } from './comparison-final.ts';
import { isQuantizationTrial, isModelTrial, modelTrials, modelFiles, modelEvent, modelObservation } from './comparison-model.ts';
import type { ModelEvent } from './comparison-model.ts';
import { auditRule, isThoughtTrial, thoughtSteps, thoughtTrials } from './comparison-thought.ts';
import { comparisonScenarios } from '../diagnostics/comparison-scenarios.ts';
import { concisePrompt, legacyPrompt, revisedPrompt } from '../llm/natural-dialogue.ts';
import { speakerAnalysisRule } from '../core/domain/conversation.ts';
import type { SpeakerAnalysis } from '../core/domain/conversation.ts';
import { focusStop, currentStop, matchesStop, stopRule } from '../core/domain/stop.ts';
import { array, boolean, id, instant, integer, nullable, object, oneOf, string, text } from '../core/domain/schema.ts';
import type { Rule, Shape } from '../core/domain/schema.ts';
import { buildInfo } from '../core/build-info.ts';
import type { InputVersion } from '../llm/roleplay-input.ts';
import { currentInput } from '../llm/roleplay-input.ts';
import { defaultContext } from '../llm/context-budget.ts';
import type { ComparisonScenario } from '../diagnostics/comparison-schema.ts';
import { emptyHost, hostRule, v4Host, legacyHost, measurement, writes } from './comparison-record.ts';
import type { Host } from './comparison-record.ts';
import { focusVersion, evaluationRule, humanRule, suiteVersion, reviewVersion, revisionReview } from './comparison-evaluation.ts';
import { temperatureTrials, isTemperatureTrial, rangeTrials, samplerTrialHost, samplerSteps, isSamplerTrial, focusInputs, isSampler, samplers, samplerHost } from './comparison-sampler.ts';

declare const __BUILD_SHA__: string | null;
export const inputTrials = { inputLegacy: '旧入力 R11', inputCurrent: '新入力 ' + currentInput } as const;
export type InputTrial = keyof typeof inputTrials;
export function isInputTrial(mode: string): mode is InputTrial {
  return mode === 'inputLegacy' || mode === 'inputCurrent';
}
export const stopTrials = { stopLegacy: '旧停止 R11', stopCurrent: '新停止 ' + currentStop } as const;
export type StopTrial = keyof typeof stopTrials;
export function isStopTrial(mode: string): mode is StopTrial {
  return mode === 'stopLegacy' || mode === 'stopCurrent';
}
export const promptTrials = { promptLegacy: '旧プロンプト ' + legacyPrompt, promptCurrent: '新プロンプト ' + concisePrompt } as const;
export const revisionTrials = { revisionLegacy: '前版 ' + concisePrompt, revisionCurrent: '修正版 ' + revisedPrompt } as const;
export function isRevision(mode: string): mode is keyof typeof revisionTrials {
  return mode === 'revisionLegacy' || mode === 'revisionCurrent';
}
export type PromptTrial = keyof typeof promptTrials | keyof typeof revisionTrials;
export function isPromptTrial(mode: string): mode is PromptTrial {
  return isRevision(mode) || mode === 'promptLegacy' || mode === 'promptCurrent';
}
export type FiveTrial = InputTrial | StopTrial | PromptTrial;
export function isFiveTrial(mode: string): mode is FiveTrial {
  return isInputTrial(mode) || isStopTrial(mode) || isPromptTrial(mode);
}
const inputOrder = ['dialogue', 'action', 'thought', 'direction', 'free'] as const;
export const suiteTrials = { suiteA: '総合 A R11', suiteB: '総合 B ' + concisePrompt, suiteC: '総合 C ' + revisedPrompt } as const;
export type SuiteTrial = keyof typeof suiteTrials;
export function isSuite(mode: string): mode is SuiteTrial {
  return Object.prototype.hasOwnProperty.call(suiteTrials, mode);
}
export const modes = { ...modelTrials, ...temperatureTrials, ...rangeTrials, ...thoughtTrials, ...suiteTrials, ...inputTrials, ...stopTrials, ...promptTrials, ...revisionTrials, single: '単発', quick: '簡易', standard: '標準', detailed: '詳細', contrast: '形式比較', ...samplers } as const;
export type Mode = keyof typeof modes;
export const counts = { F10: 10, G0: 25, G1: 25, G0D: 125, G1D: 125, C20: 20, Q0: 20, Q1: 20, M0: 20, M1: 20, T0: 20, T1: 20, S0: 20, S1: 20, P1: 10, P2: 10, suiteA: 25, suiteB: 25, suiteC: 25, revisionLegacy: 5, revisionCurrent: 5, promptLegacy: 5, promptCurrent: 5, stopLegacy: 5, stopCurrent: 5, inputLegacy: 5, inputCurrent: 5, single: 1, quick: 3, standard: 25, detailed: 125, contrast: 3, A: 8, B: 8, C: 8 } as const;
export const conditions = Object.freeze({
  protocol: 'A-2-2.1', promptVersion: 'R11', inputVersion: 'R11', stopVersion: 'R11',
  commit: typeof __BUILD_SHA__ === 'string' ? __BUILD_SHA__ : null, app: buildInfo.version, sdk: buildInfo.sdkVersion,
  format: 'number', preset: 'standard', context: defaultContext,
});
export const formats = { number: '番号方式', natural: '自然文方式' } as const;
export type TrialFormat = keyof typeof formats;
export function trialSettings(format: TrialFormat, mode: Mode) {
  if (isSamplerTrial(mode) || isThoughtTrial(mode)) format = 'natural';
  if (r11Trial(mode)) format = 'number';
  if (isSuite(mode)) format = mode === 'suiteA' ? 'number' : 'natural';
  const inputVersion: InputVersion = format === 'natural' && mode !== 'contrast' && mode !== 'inputLegacy' ? currentInput : 'R11';
  const stopVersion = mode === 'F10' ? focusStop : format === 'natural' && mode !== 'contrast' && mode !== 'stopLegacy' && !isInputTrial(mode)
    ? currentStop : 'R11';
  const preserve = mode === 'contrast' || isInputTrial(mode) || isStopTrial(mode) || mode === 'promptLegacy' || isSampler(mode);
  const promptVersion = format !== 'natural' ? 'R11' : preserve ? legacyPrompt :
    isSamplerTrial(mode) || isThoughtTrial(mode) || mode === 'suiteB' || mode === 'promptCurrent' || mode === 'revisionLegacy' ? concisePrompt : revisedPrompt;
  const protocol = mode === 'F10' ? 'A-5-2.1/P2' : isFinalTrial(mode) ? 'A-5-1.1/' + finalGroup(mode) : isQuantizationTrial(mode) ? 'A-4-2.1/P2' : isModelTrial(mode) ? 'A-4-1.1/P2' : isTemperatureTrial(mode) ? 'A-3-2.1/P2' : isSamplerTrial(mode) ? 'A-3-1.1/P2' :
    isThoughtTrial(mode) ? 'A-2-6.1/' + mode : isSuite(mode) ? suiteVersion : isRevision(mode) ? revisedPrompt :
    isPromptTrial(mode) ? concisePrompt : isStopTrial(mode) ? currentStop : conditions.protocol;
  return { ...conditions, protocol, format, inputVersion, stopVersion, promptVersion } as const;
}
const step = object({ roomId: id, inputId: id, repetition: integer });
const resultFields = {
  generationId: nullable(id), raw: string, issues: array(text),
  outcome: oneOf('completed', 'failed', 'stopped', 'interrupted', 'timeout', 'budget'),
};
const measured = { ...resultFields, metrics: nullable(measurement), saves: writes };
const fields = { ...measured, evaluation: nullable(evaluationRule), human: nullable(humanRule), first: nullable(boolean) };
const priorResult = object(fields);
const tracedResult = object({ ...fields, stop: stopRule });
const reviewedResult = object({ ...fields, stop: stopRule, reevaluation: evaluationRule });
const analyzedResult = object({ ...fields, stop: stopRule, speakerAnalysis: speakerAnalysisRule });
const analyzedReview = object({ ...fields, stop: stopRule, speakerAnalysis: speakerAnalysisRule, reevaluation: evaluationRule });
const legacyResult: Rule<Shape<typeof priorResult> & { speakerAnalysis?: SpeakerAnalysis; stop?: Shape<typeof stopRule>; reevaluation?: Shape<typeof evaluationRule> }> =
  (value): value is Shape<typeof legacyResult> => priorResult(value) ||
    ((tracedResult(value) || analyzedResult(value) || ((reviewedResult(value) || analyzedReview(value)) &&
      (value.reevaluation.version === reviewVersion || value.reevaluation.version === revisionReview || value.reevaluation.version === suiteVersion || value.reevaluation.version === focusVersion) && value.evaluation !== null))
      && matchesStop(value.raw, value.stop));
const recoveredReview = object({ ...fields, reevaluation: evaluationRule });
const suiteData = object({ order: integer, unquotedLines: array(integer) });
const dynamicFields = { order: integer, unquotedLines: array(integer), repeated: nullable(boolean) };
const samplerData = object(dynamicFields);
const modelData = object({ ...dynamicFields, observation: modelObservation });
const finalResult = object({ ...dynamicFields, observation: modelObservation, final: finalData });
const dynamicData: Rule<Shape<typeof samplerData> & { observation?: Shape<typeof modelObservation>; final?: Shape<typeof finalData> }> =
  (v): v is Shape<typeof dynamicData> => samplerData(v) || modelData(v) || finalResult(v);
const privacyData = object({ order: integer, unquotedLines: array(integer), audit: nullable(auditRule), skipped: boolean });
const result: Rule<Shape<typeof legacyResult> & { dynamic?: Shape<typeof dynamicData>; privacy?: Shape<typeof privacyData>; suite?: Shape<typeof suiteData> }> =
  (value): value is Shape<typeof result> => {
    if (value && typeof value === 'object' && 'dynamic' in value) {
      const { dynamic, ...base } = value;
      return dynamicData(dynamic) && (legacyResult(base) || (recoveredReview(base) && (base.reevaluation.version === suiteVersion || base.reevaluation.version === focusVersion)));
    }
    if (value && typeof value === 'object' && 'privacy' in value) {
      const { privacy, ...base } = value;
      return privacyData(privacy) && legacyResult(base);
    }
    if (!value || typeof value !== 'object' || !('suite' in value)) return legacyResult(value);
    const { suite, ...rest } = value;
    return suiteData(suite) && (legacyResult(rest) || (recoveredReview(rest) && rest.reevaluation.version === suiteVersion));
  };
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
const plainBatch = object({ ...current, mode: oneOf('single', 'quick', 'standard', 'detailed', 'contrast', 'inputLegacy', 'inputCurrent', 'stopLegacy', 'stopCurrent', 'promptLegacy', 'promptCurrent', 'revisionLegacy', 'revisionCurrent', 'suiteA', 'suiteB', 'suiteC', 'F10', 'G0', 'G1', 'G0D', 'G1D', 'C20', 'Q0', 'Q1', 'M0', 'M1', 'T0', 'T1', 'S0', 'S1', 'P1', 'P2', 'A', 'B', 'C'),
  host: hostRule });
const events = array(modelEvent);
export type Batch = Shape<typeof plainBatch> & { modelLog?: ModelEvent[] };
export const batchRule: Rule<Batch> = (v): v is Batch => {
  if (!v || typeof v !== 'object' || !('modelLog' in v)) return plainBatch(v) && !isModelTrial(v.mode);
  const { modelLog, ...base } = v;
  return plainBatch(base) && isModelTrial(base.mode) && events(modelLog);
};
// S1 and T0 have equal host settings but distinct protocols, progress and order.
export function sameSamplerStudy(a: Batch, b: Batch) {
  return isSamplerTrial(a.mode) && isSamplerTrial(b.mode) &&
    a.settings.protocol === b.settings.protocol && a.settings.commit === b.settings.commit;
}
export type TrialResult = Shape<typeof result>;
export type Attempt = Omit<TrialResult, 'human' | 'evaluation' | 'reevaluation' | 'first' | 'privacy' | 'dynamic'> &
  { audit?: Shape<typeof auditRule>; reasoningDelta?: boolean | null; finalAudit?: Shape<typeof finalAudit> };
type Room = { roomId: string; scenarioId: string; scenarioVersion: number; inputs: ComparisonScenario['inputs'] };

export function makeBatch(mode: Mode, rooms: Room[], inputId: string, host: Host = emptyHost(), format: TrialFormat = 'number'): Batch {
  const steps: Batch['steps'] = [];
  const quick = mode === 'quick' || mode === 'contrast';
  const singleRoom = quick || mode === 'single';
  const repetitions = isFinalTrial(mode) ? (extended(mode) ? 5 : 1) : isSamplerTrial(mode) || isSampler(mode) ? 2 : mode === 'detailed' ? 5 : quick ? 3 : 1;
  for (let repetition = 1; repetition <= repetitions; repetition++) {
    for (const room of rooms) {
      if (mode === 'F10') {
        for (const { scene, input } of focusSteps) {
          if (scene.id === room.scenarioId) steps.push({ roomId: room.roomId, inputId: input.id, repetition });
        }
        continue;
      }
      if (!isFinalTrial(mode) && (isSamplerTrial(mode) || isThoughtTrial(mode))) {
        for (const { scene, input } of isSamplerTrial(mode) ? samplerSteps : thoughtSteps) {
          if (scene.id === room.scenarioId) steps.push({ roomId: room.roomId, inputId: input.id, repetition });
        }
        continue;
      }
      if (isFiveTrial(mode)) {
        for (const kind of inputOrder) steps.push({ roomId: room.roomId, inputId: 'harbor-' + kind, repetition });
        continue;
      }
      for (const input of room.inputs) {
        if (isSampler(mode) && !focusInputs.some(f => f.input === input.id)) continue;
        if (!singleRoom || input.id === inputId) steps.push({ roomId: room.roomId, inputId: input.id, repetition });
      }
    }
  }
  if (steps.length !== counts[mode]) throw new Error('試験条件が不正です。');
  return { id: crypto.randomUUID(), createdAt: new Date().toISOString(), mode, host, settings: trialSettings(format, mode),
    ...(isModelTrial(mode) ? { modelLog: [] } : {}), steps, results: [], state: 'ready' };
}

export function validatePlans(plans: Batch[], rooms: Room[]) {
  const lookup = new Map(rooms.map(room => [room.roomId, room]));
  const owners = new Map<string, string>();
  if (new Set(plans.map(row => row.id)).size !== plans.length) throw new Error('Duplicate comparison plan');
  const studyOrders = new Map<string, Set<number>>();
  const privacyOrders = new Set<number>();
  const orders = new Set<number>();
  const suite = plans.filter(p => isSuite(p.mode));
  const fixtures = suite.length ? comparisonScenarios(2).flatMap(scene => scene.inputs.map(input => ({ scene, input }))) : [];
  for (const plan of plans) {
    if (plan.steps.length !== counts[plan.mode] || plan.results.length > plan.steps.length ||
        (plan.state === 'completed') !== (plan.results.length === plan.steps.length)) throw new Error('Invalid trial count');
    if (isSuite(plan.mode)) {
      const fixed = trialSettings('number', plan.mode);
      const peers = suite.filter(p => p.settings.commit === plan.settings.commit);
      if (peers.some(p => (p !== plan && p.mode === plan.mode) ||
          p.host.layla !== plan.host.layla || p.host.laylaSource !== plan.host.laylaSource) ||
          plan.settings.format !== fixed.format || plan.settings.inputVersion !== fixed.inputVersion ||
          plan.settings.stopVersion !== fixed.stopVersion || plan.settings.promptVersion !== fixed.promptVersion ||
          plan.settings.protocol !== suiteVersion || plan.settings.preset !== fixed.preset) {
        throw new Error('総合比較は同じビルド・Layla版で各条件1回です。履歴を確認してください。');
      }
      for (const row of plan.results) {
        if (!row.suite?.order || orders.has(row.suite.order) || (row.evaluation && row.reevaluation?.version !== suiteVersion))
          throw new Error('総合比較の順序または評価版が不正です。');
        orders.add(row.suite.order);
      }
    } else if (plan.results.some(row => row.suite)) throw new Error('総合比較以外の実行順です。');
    if (isSamplerTrial(plan.mode)) {
      const fixed = trialSettings('natural', plan.mode);
      const peers = plans.filter(p => sameSamplerStudy(plan, p));
      if (peers.some(p => (p !== plan && p.mode === plan.mode) || p.host.layla !== plan.host.layla ||
          p.host.laylaSource !== plan.host.laylaSource || p.settings.sdk !== plan.settings.sdk) ||
          plan.settings.format !== fixed.format || plan.settings.inputVersion !== fixed.inputVersion ||
          plan.settings.stopVersion !== fixed.stopVersion || plan.settings.promptVersion !== fixed.promptVersion ||
          plan.settings.protocol !== fixed.protocol || plan.settings.preset !== fixed.preset)
        throw new Error('サンプラー比較は同じビルド・Layla版で各条件1回です。');
      if (isModelTrial(plan.mode)) {
        let lastStep = 0;
        for (const entry of plan.modelLog ?? []) {
          if (entry.after < lastStep || entry.after > plan.results.length ||
              (entry.kind === 'confirmed') !== !!entry.check || (entry.check && entry.check.file !== modelFiles[plan.mode]))
            throw new Error('モデル確認記録が不正です。');
          lastStep = entry.after;
        }
      }
      const study = JSON.stringify([plan.settings.protocol, plan.settings.commit]);
      const seen = studyOrders.get(study) ?? new Set<number>();
      studyOrders.set(study, seen);
      let last = 0;
      for (const row of plan.results) {
        const order = row.dynamic?.order;
        const expectedReview = plan.mode === 'F10' ? focusVersion : suiteVersion;
        if (plan.mode === 'F10' && row.evaluation && !row.dynamic?.final?.adjustment)
          throw new Error('重点試験の判定がありません。');
        if (isFinalTrial(plan.mode) !== !!row.dynamic?.final || isModelTrial(plan.mode) !== !!row.dynamic?.observation || !order || order <= last || seen.has(order) || (row.reevaluation && row.reevaluation.version !== expectedReview) || (row.evaluation && !row.reevaluation))
          throw new Error('サンプラー比較の実行順または評価版が不正です。');
        seen.add(order);
        last = order;
      }
    } else if (plan.results.some(row => row.dynamic)) throw new Error('サンプラー比較以外の実行順です。');
    if (isThoughtTrial(plan.mode)) {
      const fixed = trialSettings('natural', plan.mode);
      const peers = plans.filter(p => isThoughtTrial(p.mode) && p.settings.commit === plan.settings.commit);
      if (peers.some(p => (p !== plan && p.mode === plan.mode) || p.host.layla !== plan.host.layla ||
          p.host.laylaSource !== plan.host.laylaSource) || plan.settings.format !== fixed.format ||
          plan.settings.inputVersion !== fixed.inputVersion || plan.settings.stopVersion !== fixed.stopVersion ||
          plan.settings.promptVersion !== fixed.promptVersion || plan.settings.protocol !== fixed.protocol ||
          plan.settings.preset !== fixed.preset) throw new Error('心の声比較は同じビルド・Layla版で各条件1回です。');
      for (const row of plan.results) {
        if (!row.privacy?.order || privacyOrders.has(row.privacy.order) ||
            (row.evaluation && row.reevaluation?.version !== suiteVersion)) throw new Error('心の声比較の記録が不正です。');
        privacyOrders.add(row.privacy.order);
      }
    } else if (plan.results.some(row => row.privacy)) throw new Error('心の声比較以外の送信検査です。');
    if (isSamplerTrial(plan.mode) || isThoughtTrial(plan.mode) || isSuite(plan.mode) || isSampler(plan.mode) || plan.mode === 'contrast' || isFiveTrial(plan.mode)) {
      const expected = isSamplerTrial(plan.mode) ? samplerTrialHost(plan.mode) : samplerHost(isSampler(plan.mode) ? plan.mode : 'B');
      if (plan.host.laylaSource === 'SDK' && plan.host.layla) {
        expected.layla = plan.host.layla;
        expected.laylaSource = 'SDK';
      }
      if (plan.settings.context !== 8192 || (Object.keys(expected) as (keyof Host)[]).some(k => expected[k] !== plan.host[k])) {
        throw new Error('重点試験の記録条件が一致しません。');
      }
      plan.steps.forEach((step, i) => {
        const room = lookup.get(step.roomId);
        if (isThoughtTrial(plan.mode)) {
          const { scene, input } = thoughtSteps[i]!;
          const saved = room?.inputs.find(row => row.id === step.inputId);
          if (room?.scenarioId !== scene.id || room.scenarioVersion !== scene.version || step.repetition !== 1 ||
              step.inputId !== input.id || saved?.body !== input.body || saved.mode !== input.mode ||
              (i % 2 && step.roomId !== plan.steps[i - 1]?.roomId)) throw new Error('心の声比較の入力が一致しません。');
          return;
        }
        if (isSamplerTrial(plan.mode) || isSuite(plan.mode)) {
          const fixedSteps = plan.mode === 'F10' ? focusSteps : plan.mode === 'C20' ? conversationSteps : isFinalTrial(plan.mode) ? generalSteps :
            isSamplerTrial(plan.mode) ? samplerSteps : fixtures;
          const { scene, input } = fixedSteps[i % fixedSteps.length]!;
          const repetition = 1 + Math.floor(i / fixedSteps.length);
          if (plan.mode === 'C20' && step.roomId !== plan.steps[0]?.roomId) throw new Error('連続会話のルームが異なります。');
          const saved = room?.inputs.find(r => r.id === step.inputId);
          if (room?.scenarioId !== scene.id || room.scenarioVersion !== scene.version || step.repetition !== repetition ||
              step.inputId !== input.id || saved?.body !== input.body || saved.mode !== input.mode)
            throw new Error('比較の固定入力が一致しません。');
          return;
        }
        if (isFiveTrial(plan.mode)) {
          const fixed = trialSettings('natural', plan.mode);
          if (plan.settings.format !== 'natural' || plan.settings.stopVersion !== fixed.stopVersion ||
              plan.settings.promptVersion !== fixed.promptVersion || plan.settings.inputVersion !== fixed.inputVersion ||
              (isPromptTrial(plan.mode) && (plan.settings.preset !== fixed.preset || plan.settings.protocol !== fixed.protocol)) ||
              room?.scenarioId !== 'harbor' || room.scenarioVersion !== 2 || step.inputId !== 'harbor-' + inputOrder[i] ||
              step.repetition !== 1 || step.roomId !== plan.steps[0]?.roomId ||
              !room.inputs.some(row => row.id === step.inputId && row.mode === inputOrder[i])) {
            throw new Error('5入力の比較条件が一致しません。');
          }
          return;
        }
        if (plan.mode === 'contrast') {
          if (room?.scenarioId !== 'harbor' || room.scenarioVersion !== 2 || step.inputId !== 'harbor-dialogue' ||
              step.repetition !== i + 1) throw new Error('形式比較の入力が一致しません。');
          return;
        }
        const target = focusInputs[i % focusInputs.length]!;
        if (step.inputId !== target.input || room?.scenarioId !== target.scenario || room.scenarioVersion !== target.version ||
            step.repetition !== Math.floor(i / focusInputs.length) + 1) throw new Error('重点試験の入力が一致しません。');
      });
    }
    if (plan.results.some(r => r.stop && r.stop.version !== plan.settings.stopVersion)) throw new Error('停止処理版が一致しません。');
    for (const step of plan.steps) {
      const room = lookup.get(step.roomId);
      if (!room?.inputs.some(row => row.id === step.inputId) || !step.repetition ||
          (owners.has(step.roomId) && owners.get(step.roomId) !== plan.id)) throw new Error('Invalid comparison step');
      owners.set(step.roomId, plan.id);
    }
  }
  for (const seen of studyOrders.values()) {
    if ([...seen].some(n => n > seen.size)) throw new Error('サンプラー比較の実行順に欠番があります。');
  }
}
