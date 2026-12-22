import type { LlmMessage } from '../core/domain/conversation.ts';

export type SaveMetric = { kind: 'storage'; operation: 'load' | 'commit'; ms: number; success: boolean };
export type Timing = { sentAt: number | null; firstEventAt: number | null; firstTextAt: number | null; endedAt: number };
export type Comparison = {
  variant: 'number' | 'name' | 'baseline' | 'natural'; preset: 'fast' | 'standard' | 'quality' | 'custom';
  identified: boolean | null; validFormat: boolean; violation: boolean; suspected: boolean; clean: boolean;
};
export type GenerationMetric = Partial<Comparison> & {
  kind: 'generation'; outcome: 'completed' | 'stopped' | 'timeout' | 'error';
  ttftMs: number | null; firstEventMs: number | null; totalMs: number | null;
  inputChars: number; outputChars: number; estimatedInputTokens: number; requestBytes: number;
  promptBuildMs?: number; parserMs?: number; renderUpdates?: number;
  exactInputTokens: number | null; exactOutputTokens: number | null;
  charsPerSecond: number | null; tokensPerSecond: number | null;
  commonPrefixChars: number | null; commonWholeMessages: number | null;
};
export type Metric = SaveMetric | GenerationMetric;
type Input = {
  outcome: GenerationMetric['outcome']; request: readonly LlmMessage[]; prior: readonly LlmMessage[] | undefined;
  promptBuildMs?: number; parserMs?: number; renderUpdates?: number;
  output: string; timing: Timing; exactTokens: { input: number; output: number } | undefined;
};

function chars(value: string): number {
  let count = 0;
  for (const _ of value) count++;
  return count;
}

export function prefix(previous: readonly LlmMessage[], current: readonly LlmMessage[]) {
  let commonPrefixChars = 0;
  let commonWholeMessages = 0;
  for (let i = 0; i < Math.min(previous.length, current.length); i++) {
    const a = previous[i];
    const b = current[i];
    if (!a || !b || a.role !== b.role) break;
    if (a.content === b.content) {
      commonPrefixChars += chars(a.content);
      commonWholeMessages++;
      continue;
    }
    const other = b.content[Symbol.iterator]();
    for (const character of a.content) {
      if (other.next().value !== character) break;
      commonPrefixChars++;
    }
    break;
  }
  return { commonPrefixChars, commonWholeMessages };
}

function elapsed(start: number | null, end: number | null): number | null {
  return start === null || end === null || !Number.isFinite(end - start) || end < start ? null : end - start;
}

function tokenCount(value: number | undefined): number | null {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function generationMetric(input: Input): GenerationMetric {
  const { timing, request, outcome } = input;
  const inputChars = request.reduce((sum, message) => sum + chars(message.content), 0);
  const inputBytes = request.reduce((sum, message) => sum + new TextEncoder().encode(message.content).length, 0);
  const outputChars = chars(input.output);
  const decodeMs = elapsed(timing.firstTextAt, timing.endedAt);
  const exactInputTokens = tokenCount(input.exactTokens?.input);
  const exactOutputTokens = tokenCount(input.exactTokens?.output);
  return {
    kind: 'generation', outcome,
    ttftMs: elapsed(timing.sentAt, timing.firstTextAt), firstEventMs: elapsed(timing.sentAt, timing.firstEventAt),
    totalMs: elapsed(timing.sentAt, timing.endedAt), inputChars, outputChars,
    requestBytes: new TextEncoder().encode(JSON.stringify(request)).length,
    ...(input.promptBuildMs !== undefined ? { promptBuildMs: input.promptBuildMs } : {}),
    ...(input.parserMs !== undefined ? { parserMs: input.parserMs, renderUpdates: input.renderUpdates ?? 0 } : {}),
    estimatedInputTokens: Math.ceil(inputBytes / 4), exactInputTokens, exactOutputTokens,
    charsPerSecond: decodeMs ? outputChars * 1000 / decodeMs : null,
    tokensPerSecond: decodeMs && exactOutputTokens !== null ? exactOutputTokens * 1000 / decodeMs : null,
    ...(input.prior ? prefix(input.prior, request) : { commonPrefixChars: null, commonWholeMessages: null }),
  };
}

export function compareRoleplay(rows: readonly Metric[]) {
  const groups = new Map<string, GenerationMetric[]>();
  for (const row of rows) {
    if (row.kind !== 'generation' || row.outcome !== 'completed' || !row.variant || !row.preset) continue;
    const key = row.variant + '/' + row.preset;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return Array.from(groups, ([condition, group]) => {
    const count = group.length;
    const speakers = group.filter(row => row.identified != null);
    return { condition, count, medianTtftMs: median(group.map(row => row.ttftMs)),
      medianTotalMs: median(group.map(row => row.totalMs)), medianChars: median(group.map(row => row.outputChars)),
      speakerSamples: speakers.length,
      speakerRate: speakers.length ? speakers.filter(row => row.identified).length / speakers.length : null,
      formatRate: group.filter(row => row.validFormat).length / count,
      violations: group.filter(row => row.violation).length, suspected: group.filter(row => row.suspected).length,
      cleanRate: group.filter(row => row.clean).length / count };
  });
}

export function median(values: (number | null)[]): number | null {
  const sorted = values.filter((value): value is number => value !== null).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? null;
  const a = sorted[middle - 1];
  const b = sorted[middle];
  return a === undefined || b === undefined ? null : (a + b) / 2;
}

export function summarize(rows: readonly Metric[]) {
  const generations = rows.filter(row => row.kind === 'generation');
  const stores = rows.filter(row => row.kind === 'storage');
  const completed = generations.filter(row => row.outcome === 'completed');
  const writes = stores.filter(row => row.operation === 'commit' && row.success);
  return {
    generations: generations.length, completed: completed.length,
    stopped: generations.filter(row => row.outcome === 'stopped').length,
    timeouts: generations.filter(row => row.outcome === 'timeout').length,
    errors: generations.filter(row => row.outcome === 'error').length,
    storageFailures: stores.filter(row => !row.success).length,
    medianTtftMs: median(completed.map(row => row.ttftMs)),
    medianTotalMs: median(completed.map(row => row.totalMs)),
    medianSaveMs: median(writes.map(row => row.ms)),
  };
}
