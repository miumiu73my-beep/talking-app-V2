import { conversation, isFinalTrial, r11Trial, extended } from './comparison-final.ts';
import { isQuantizationTrial, isModelTrial, modelSources } from './comparison-model.ts';
import type { ModelEvent } from './comparison-model.ts';
import { isThoughtTrial, thoughtScenarios, thoughtEvidence } from './comparison-thought.ts';
import { isTemperatureTrial, samplerAxis, isSamplerTrial, isSampler } from './comparison-sampler.ts';
import type { SamplerTrial, Sampler } from './comparison-sampler.ts';
import { checks, evaluate } from './comparison-evaluation.ts';
import { median } from '../diagnostics/metrics.ts';
import { comparisonScenarios } from '../diagnostics/comparison-scenarios.ts';
import type { ComparisonScenario } from '../diagnostics/comparison-schema.ts';
import type { Generation } from '../core/domain/conversation.ts';
import { modes, isSuite, isFiveTrial, isInputTrial, isPromptTrial, isRevision, isStopTrial } from './comparison-plan.ts';
import type { Batch, TrialResult } from './comparison-plan.ts';
import { criteria, promptCriteria, fields } from './comparison-record.ts';
import type { Rating } from './comparison-record.ts';

type Room = { roomId: string; scenarioId: string; scenarioVersion: number; inputs: ComparisonScenario['inputs'];
  data: { generations: Generation[] } };
type Condition = { modelStudy?: { source: string; log: ModelEvent[]; effectiveThinking: null; effectiveTemplate: null };
  sampler: Sampler | SamplerTrial | null; name: string; settings: Batch['settings']; host: Batch['host']; dataVersion: number };
export const inputNames = { dialogue: '台詞', free: '自由入力', action: '行動', thought: '心の声', direction: '進行指示' };
export const missing = '未取得';

function describeResult(row?: TrialResult) {
  const metrics = row?.metrics;
  const issues = row?.issues ?? [];
  const complete = row?.outcome === 'completed';
  const writes = row?.saves ?? [];
  const reason = row?.outcome === 'completed' || row?.outcome === 'failed' ? null : row?.outcome;
  return {
    outcome: row?.outcome ?? 'unexecuted', raw: row?.raw ?? null, issues,
    promptChars: metrics?.promptChars ?? null, systemChars: metrics?.systemChars ?? null,
    error: metrics?.error ?? null,
    stop: row?.stop ?? null, keptChars: row?.stop?.keptChars ?? null,
    stopReason: row?.stop && row.stop.reason !== 'sdk' ? row.stop.reason : metrics?.sdkFinish ? 'SDK/' + metrics.sdkFinish : reason ?? null,
    speakerAnalysis: row?.speakerAnalysis ?? null,
    identified: row?.speakerAnalysis ? row.speakerAnalysis.strictIdentified : metrics?.identified ?? null,
    violation: complete ? issues.includes('control') : null, suspected: complete ? issues.includes('suspect') : null,
    validFormat: complete ? row?.speakerAnalysis?.strictFormat ?? !issues.some(kind => ['speaker', 'format', 'kind'].includes(kind)) : null,
    ttftMs: metrics?.ttftMs ?? null, firstEventMs: metrics?.firstEventMs ?? null, totalMs: metrics?.totalMs ?? null,
    outputChars: row && row.outcome !== 'budget' && !(row.outcome === 'interrupted' && !row.raw) ? Array.from(row.raw).length : null,
    charsPerSecond: metrics?.charsPerSecond ?? null, tokensPerSecond: metrics?.tokensPerSecond ?? null,
    exactInputTokens: metrics?.exactInputTokens ?? null, exactOutputTokens: metrics?.exactOutputTokens ?? null,
    writes, saveMs: writes.length ? writes.reduce((a, b) => a + b, 0) : null,
  };
}

// Never count an attempted dispatch as an unexecuted step after a crash.
// A saved candidate is replaced by its definitive result on manual resume.
function provisional(room: Room, batch: Batch): TrialResult | undefined {
  const candidate = room.data.generations[room.data.generations.length - 1];
  if (!candidate || candidate.turn?.dispatch === 'prepared' ||
      batch.results.some(r => r.generationId === candidate.id)) return;
  const state = candidate.state;
  return { ...(candidate.stop ? { stop: candidate.stop } : {}), first: null, human: null, evaluation: null, generationId: candidate.id, raw: candidate.raw, metrics: null, saves: [], issues: [],
    outcome: candidate.error === 'timeout' ? 'timeout' :
      state === 'pending' || state === 'streaming' ? 'interrupted' : state };
}

function conditionValues(c: Condition) {
  const { settings, host, dataVersion } = c;
  return [c.sampler, dataVersion, settings.app, settings.commit, settings.protocol, settings.sdk,
    settings.promptVersion, settings.inputVersion, settings.stopVersion, settings.format, settings.preset,
    settings.context, ...Object.keys(fields).map(k => host[k as keyof typeof fields])];
}

// Project only synthetic fixtures, frozen settings, measurements and responses.
// Never serialize a room, its messages, the diagnostic log or a bridge response.
export function buildReport(batches: Batch[], rooms: Room[], ratings: Rating[]) {
  const privacyCatalog = thoughtScenarios();
  const catalog = [...comparisonScenarios(), ...comparisonScenarios(2)];
  const lookup = new Map(rooms.map(room => [room.roomId, room]));
  const conditions: Condition[] = [];
  const keys = new Map<string, string>();
  // The revised suite changes only harbor. Keep all 25 inputs of one suite together.
  const versions = batches.map(plan => Math.max(...plan.steps.map(step => lookup.get(step.roomId)!.scenarioVersion)));
  const trials = batches.flatMap((plan, batch) => plan.steps.map((step, index) => {
    const room = lookup.get(step.roomId)!;
    const scenario = (plan.mode === 'C20' ? [conversation] : isThoughtTrial(plan.mode) ? privacyCatalog : catalog).find(s => s.id === room.scenarioId && s.version === room.scenarioVersion);
    const input = scenario?.inputs.find(i => i.id === step.inputId);
    const saved = room.inputs.find(i => i.id === step.inputId);
    if (!scenario || !input || input.mode !== saved?.mode || input.body !== saved.body) {
      throw new Error('内蔵データと異なる試行は書き出せません。');
    }
    const sampler = isSamplerTrial(plan.mode) || isSampler(plan.mode) ? plan.mode : null;
    const contrast = plan.mode === 'contrast';
    const name = isSamplerTrial(plan.mode) || isThoughtTrial(plan.mode) || isSuite(plan.mode) || isFiveTrial(plan.mode) ? modes[plan.mode] + ' #' + (batch + 1) :
      contrast ? (plan.settings.format === 'natural' ? '自然文' : '番号') + ' #' + (batch + 1) : sampler ? '重点 ' + sampler + ' #' + (batch + 1) : 'C' + (conditions.length + 1);
    const c: Condition = { name, sampler,
      ...(isModelTrial(plan.mode) ? { modelStudy: { source: modelSources[plan.mode], log: plan.modelLog ?? [],
        effectiveThinking: null, effectiveTemplate: null } } : {}), settings: plan.settings, host: plan.host, dataVersion: versions[batch]! };
    const key = JSON.stringify(conditionValues(c)) + (plan.host.model && !sampler && !contrast && !isThoughtTrial(plan.mode) && !isSuite(plan.mode) && !isFiveTrial(plan.mode) ? '' : '/' + batch);
    if (!keys.has(key)) { keys.set(key, c.name); conditions.push(c); }
    const pending = index === plan.results.length ? provisional(room, plan) : undefined;
    const result = plan.results[index];
    const details = describeResult(result ?? pending);
    const suite = result?.suite;
    const privacy = result?.privacy;
    const dynamic = result?.dynamic;
    const unquoted = (dynamic ?? privacy ?? suite)?.unquotedLines.length;
    if (result?.outcome === 'completed' && unquoted) {
      details.validFormat = false;
      details.identified = false;
    }
    if (plan.mode === 'F10' && dynamic?.final?.adjustment && result?.outcome === 'completed') {
      const { raw } = dynamic.final.adjustment;
      details.violation = raw.control;
      details.suspected = raw.suspect;
      details.validFormat = raw.format;
    }
    const parsedIdentified = unquoted ? false :
      details.speakerAnalysis?.parsedIdentified ?? (suite || dynamic ? details.identified : null);
    const original = result?.evaluation ?? null;
    const reevaluation = result?.reevaluation ?? (result?.outcome === 'completed' && !original
      ? evaluate(scenario, input, result.raw, plan.settings.format) : null);
    const assessment = reevaluation ?? original;
    const human = result?.human ?? null;
    const differences = (source: Partial<Record<typeof checks[number], boolean | null>>) =>
      checks.filter(k => human?.[k] != null && source[k] != null && human[k] !== source[k]);
    const originalDifferences = differences(original?.flags ?? { control: details.violation, suspect: details.suspected });
    const discrepancies = differences(assessment?.flags ?? {});
    const first = result?.first ?? null;
    if (pending) details.validFormat = details.violation = details.suspected = null;
    return { ...(isSamplerTrial(plan.mode) ? { thoughtPolicy: r11Trial(plan.mode) ? 'P1' : 'P2', effectiveSampler: null,
        ...(dynamic ? { dynamic, parsedIdentified } : {}) } : {}),
      ...(privacy ? { privacy: { ...privacy, ...thoughtEvidence(input.id, details.raw) }, parsedIdentified } : {}),
      ...(suite ? { suite, parsedIdentified } : {}), condition: keys.get(key)!, batch, step: index, mode: plan.mode, state: plan.state,
      scenario: scenario.id, title: scenario.snapshot.scenario.name, scenarioVersion: scenario.version,
      inputMethodVersion: plan.settings.inputVersion, input: input.id, inputVersion: scenario.version, body: input.body, inputMode: input.mode,
      original, reevaluation, human, originalDifferences, discrepancies, first,
      firstTtftMs: first === true ? details.ttftMs : null, continuousTtftMs: first === false ? details.ttftMs : null,
      speakers: assessment?.speakers ?? null, questions: assessment?.questions ?? null,
      repetition: step.repetition, provisional: !!pending, ...details };
  }));
  return { schema: 3, missing: 'null は未取得・対象外', conditions, trials, summaries: summarizeTrials(trials, ratings),
    criteria: [...criteria], promptCriteria: [...promptCriteria], ratings };
}

type Trial = ReturnType<typeof describeResult> & {
  dynamic?: TrialResult['dynamic']; privacy?: TrialResult['privacy']; parsedIdentified?: boolean | null; suite?: TrialResult['suite']; batch: number; step: number; condition: string; scenario: string; inputMode: string; original: TrialResult['evaluation'];
  reevaluation: TrialResult['evaluation']; human: TrialResult['human']; discrepancies: string[]; originalDifferences: string[];
  firstTtftMs: number | null; continuousTtftMs: number | null; speakers: number | null; questions: number | null;
};
export type Report = ReturnType<typeof buildReport>;
export type Row = Report['trials'][number];

function distribution(values: (number | null)[]) {
  const known = values.filter((n): n is number => n !== null);
  return { n: known.length, mean: known.length ? known.reduce((a, b) => a + b, 0) / known.length : null,
    median: median(known) };
}
function rate(values: (boolean | null)[]) {
  const n = values.filter(v => v !== null).length;
  const count = values.filter(Boolean).length;
  return { count, n, percent: n ? 100 * count / n : null };
}

function summarize(group: Trial[], ratings: Rating[]) {
  const members = new Set(group.map(r => r.batch + '/' + r.step));
  const preferences = [0, 4, 1, 2, 3, 5, 6, 7].map(index => {
    let wins = 0, ties = 0, losses = 0;
    for (const rating of ratings) {
      const choice = rating.choices[index];
      if (!choice || choice === 'skip') continue;
      for (const side of ['a', 'b'] as const) {
        const ref = rating[side];
        if (!members.has(ref.batch + '/' + ref.step)) continue;
        if (choice === 'tie') ties++;
        else if (choice === side.toUpperCase()) wins++;
        else losses++;
      }
    }
    return { criterion: promptCriteria[index]!, wins, ties, losses };
  });
  const attempted = group.filter(r => r.outcome !== 'unexecuted' && !r.privacy?.skipped);
  const ok = attempted.filter(r => r.outcome === 'completed');
  const interrupted = attempted.filter(r => r.outcome === 'interrupted' || r.outcome === 'stopped').length;
  const errors = attempted.length - ok.length - interrupted;
  return {
    preferences,
    repeated: rate(ok.map(r => r.dynamic?.repeated ?? null)),
    promptChars: distribution(ok.map(r => r.promptChars)), systemChars: distribution(ok.map(r => r.systemChars)),
    parsedIdentified: rate(ok.map(r => r.parsedIdentified ?? r.speakerAnalysis?.parsedIdentified ?? null)),
    recovered: rate(ok.map(r => r.speakerAnalysis ? r.speakerAnalysis.recoveredLines.length > 0 : null)),
    usableAfterRecovery: rate(ok.map(r => r.speakerAnalysis?.recoveredLines.length ? !(r.dynamic ?? r.suite ?? r.privacy)?.unquotedLines.length && r.speakerAnalysis.usableAfterRecovery : null)),
    pace: rate(ok.map(r => r.issues.includes('pace'))),
    keptChars: distribution(ok.map(r => r.keptChars)),
    automatic: rate(ok.map(r => r.stop ? r.stop.reason !== 'sdk' : null)),
    requested: rate(attempted.map(r => r.stop ? r.stop.requestedAt !== null : null)),
    endedAfterRequest: rate(attempted.map(r => r.stop?.requestedAt ? r.stop.sdkEndAt !== null : null)),
    firstTtftMs: distribution(ok.map(r => r.firstTtftMs)), continuousTtftMs: distribution(ok.map(r => r.continuousTtftMs)),
    speakers: distribution(ok.map(r => r.speakers)), questions: distribution(ok.map(r => r.questions)),
    lengths: [500, 600, 700].map(limit => rate(ok.map(r => r.outputChars === null ? null : r.outputChars > limit))),
    directionCompliance: rate(ok.map(r => {
      const failed = (r.reevaluation ?? r.original)?.flags.direction;
      return failed == null ? null : !failed;
    })),
    reevaluated: ok.filter(r => r.reevaluation).length,
    evaluations: checks.map(key => ({
      key, auto: rate(ok.map(r => (r.reevaluation ?? r.original)?.flags[key] ?? null)),
      human: rate(ok.map(r => r.human?.[key] ?? null)),
      different: ok.filter(r => r.discrepancies.includes(key)).length,
      originalDifferent: ok.filter(r => r.originalDifferences.includes(key)).length,
    })),
    planned: group.length, unexecuted: group.length - attempted.length, interrupted, errors,
    success: rate(attempted.map(r => r.outcome === 'completed')),
    violation: rate(ok.map(r => r.violation)), suspected: rate(ok.map(r => r.suspected)),
    validFormat: rate(ok.map(r => r.validFormat)), identified: rate(ok.map(r => r.identified)),
    totalMs: distribution(ok.map(r => r.totalMs)), ttftMs: distribution(ok.map(r => r.ttftMs)),
    outputChars: distribution(ok.map(r => r.outputChars)), charsPerSecond: distribution(ok.map(r => r.charsPerSecond)),
    tokensPerSecond: distribution(ok.map(r => r.tokensPerSecond)), saveMs: distribution(attempted.map(r => r.saveMs)),
  };
}
export function summarizeTrials(trials: Trial[], ratings: Rating[] = []) {
  const groups = new Map<string, { condition: string; by: string; value: string; rows: Trial[] }>();
  for (const row of trials) {
    for (const by of ['all', 'scenario', 'inputMode'] as const) {
      const value = by === 'all' ? '全体' : row[by];
      const key = [row.condition, by, value].join('/');
      const group = groups.get(key) ?? { condition: row.condition, by, value, rows: [] };
      group.rows.push(row);
      groups.set(key, group);
    }
  }
  return Array.from(groups.values(), ({ rows, ...axis }) => ({ ...axis, ...summarize(rows, ratings) }));
}

export function pairKey(a: Rating['a'], b: Rating['b']) {
  return [a.batch + ':' + a.step, b.batch + ':' + b.step].sort().join('/');
}
export function* pairs(report: Report) {
  const seen = new Set(report.ratings.map(r => pairKey(r.a, r.b)));
  const different = new Map<string, Set<string>>();
  for (const c of report.conditions) {
    const left = conditionValues(c);
    const matches = report.conditions.filter(other =>
      conditionValues(other).some((v, i) => v !== null && left[i] != null && v !== left[i]));
    different.set(c.name, new Set(matches.map(row => row.name)));
  }
  const priority = (r: Row) => isFinalTrial(r.mode) ? (extended(r.mode) ? 13 : 14) : isQuantizationTrial(r.mode) ? 12 : isModelTrial(r.mode) ? 11 : isTemperatureTrial(r.mode) ? 10 : isSamplerTrial(r.mode) ? 9 : isThoughtTrial(r.mode) ? 8 : isSuite(r.mode) ? 7 : isRevision(r.mode) ? 6 : isPromptTrial(r.mode) ? 5 : isStopTrial(r.mode) ? 4 : isInputTrial(r.mode) ? 3 : r.mode === 'contrast' ? 2 : isSampler(r.mode) ? 1 : 0;
  const sameSamplerBaseline = new Map<string, string>();
  for (const c of report.conditions) {
    if (!c.sampler || !isSamplerTrial(c.sampler)) continue;
    if (isFinalTrial(c.sampler)) {
      const settings = { ...c.settings, format: '', promptVersion: null, inputVersion: null, stopVersion: null };
      sameSamplerBaseline.set(c.name, JSON.stringify(conditionValues({ ...c, sampler: null, settings })));
      continue;
    }
    const host = { ...c.host, [samplerAxis(c.sampler)]: null };
    // In A-4-2 the fixed filename also encodes the quantization. Both are validated against the preset.
    if (isQuantizationTrial(c.sampler)) host.model = null;
    sameSamplerBaseline.set(c.name, JSON.stringify(conditionValues({ ...c, sampler: null, host })));
  }
  const samePrivacy = new Map(report.conditions.map(c => [c.name, JSON.stringify(conditionValues({
    ...c, settings: { ...c.settings, protocol: '' },
  }))]));
  const sameSuite = new Map(report.conditions.map(c => [c.name, JSON.stringify(conditionValues({
    ...c, settings: { ...c.settings, format: '', promptVersion: null, inputVersion: null, stopVersion: null },
  }))]));
  const matched = new Map(report.conditions.map(c => [c.name, JSON.stringify(conditionValues({
    ...c, settings: { ...c.settings, format: '', promptVersion: null },
  }))]));
  const sameOutput = new Map(report.conditions.map(c => [c.name, JSON.stringify(conditionValues({
    ...c, settings: { ...c.settings, inputVersion: null },
  }))]));
  const sameInput = new Map(report.conditions.map(c => [c.name, JSON.stringify(conditionValues({
    ...c, settings: { ...c.settings, stopVersion: null },
  }))]));
  const sameExceptPrompt = new Map(report.conditions.map(c => [c.name, JSON.stringify(conditionValues({
    ...c, settings: { ...c.settings, promptVersion: null },
  }))]));
  const eligible = report.trials.filter(r => r.mode !== 'C20' && r.mode !== 'F10' && !r.provisional && r.outcome === 'completed' && r.raw &&
    different.get(r.condition)?.size).sort((a, b) => priority(b) - priority(a));
  for (const [i, a] of eligible.entries()) {
    for (let j = i + 1; j < eligible.length; j++) {
      const b = eligible[j]!;
      if (priority(a) !== priority(b)) continue;
      if (isSamplerTrial(a.mode) && (a.mode === b.mode || a.repetition !== b.repetition ||
          sameSamplerBaseline.get(a.condition) !== sameSamplerBaseline.get(b.condition))) continue;
      if (isThoughtTrial(a.mode) && (a.mode === b.mode || samePrivacy.get(a.condition) !== samePrivacy.get(b.condition))) continue;
      if (isSuite(a.mode) && (a.mode === b.mode || sameSuite.get(a.condition) !== sameSuite.get(b.condition))) continue;
      if (isPromptTrial(a.mode) && (a.mode === b.mode || sameExceptPrompt.get(a.condition) !== sameExceptPrompt.get(b.condition))) continue;
      if (isStopTrial(a.mode) && (a.mode === b.mode || sameInput.get(a.condition) !== sameInput.get(b.condition))) continue;
      if (isInputTrial(a.mode) && (a.mode === b.mode || sameOutput.get(a.condition) !== sameOutput.get(b.condition))) continue;
      if (a.mode === 'contrast' && (a.repetition !== b.repetition ||
          matched.get(a.condition) !== matched.get(b.condition))) continue;
      if (isSampler(a.mode) && (a.mode === b.mode || a.repetition !== b.repetition)) continue;
      if (a.scenario === b.scenario && a.scenarioVersion === b.scenarioVersion && a.input === b.input &&
          a.body === b.body && different.get(a.condition)?.has(b.condition) && !seen.has(pairKey(a, b))) {
        yield [a, b] as const;
      }
    }
  }
}
export function checkRating(report: Report, rating: Rating) {
  for (const [a, b] of pairs(report)) {
    const expected = isFinalTrial(a.mode) || isSuite(a.mode) || isPromptTrial(a.mode) ? promptCriteria : criteria;
    if (rating.choices.length === expected.length && pairKey(a, b) === pairKey(rating.a, rating.b)) return;
  }
  throw new Error('対象外または評価済みの組です。');
}
