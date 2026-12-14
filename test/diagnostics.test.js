import test from 'node:test';
import assert from 'node:assert/strict';
import { DiagnosticsLog } from '../src/diagnostics/log.ts';
import { generationMetric, summarize } from '../src/diagnostics/metrics.ts';
import { measureStorage } from '../src/application/measured-storage.ts';
import { createMetrics } from '../src/application/diagnostic-metrics.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { meta } from './domain-fixture.js';

const timings = { sentAt: 100, firstEventAt: 120, firstTextAt: 130, endedAt: 230 };
const input = { outcome: 'completed', request: [{ role: 'system', content: '固定' }, { role: 'user', content: '🌕よ' }],
  prior: [{ role: 'system', content: '固定' }, { role: 'user', content: '🌕だ' }],
  output: '雨🌧', timing: timings, exactTokens: undefined };

test('metrics count Unicode and distinguish measured, unavailable and estimated values', () => {
  const result = generationMetric(input);
  assert.equal(result.ttftMs, 30);
  assert.equal(result.firstEventMs, 20);
  assert.equal(result.totalMs, 130);
  assert.equal(result.inputChars, 4);
  assert.equal(result.outputChars, 2);
  assert.equal(result.estimatedInputTokens, 4);
  assert.equal(result.exactInputTokens, null);
  assert.equal(result.charsPerSecond, 20);
  assert.equal(result.tokensPerSecond, null);
  assert.equal(result.commonPrefixChars, 3);
  assert.equal(result.commonWholeMessages, 1);
  const exact = generationMetric({ ...input, exactTokens: { input: 123, output: 5 } });
  assert.equal(exact.exactInputTokens, 123);
  assert.equal(exact.tokensPerSecond, 50);
});

test('unavailable timings and a role boundary are handled without fictional measurements', () => {
  const result = generationMetric({ ...input, outcome: 'error', prior: [{ role: 'user', content: '固定' }],
    timing: { sentAt: null, firstEventAt: null, firstTextAt: null, endedAt: 230 } });
  assert.equal(result.commonWholeMessages, 0);
  assert.equal(result.commonPrefixChars, 0);
  assert.equal(result.charsPerSecond, null);
  assert.equal(result.ttftMs, null);
  assert.equal(summarize([result]).medianTtftMs, null);
});

test('summary uses completed TTFT and successful storage commits, tracks failures and stops', () => {
  const gen = generationMetric(input);
  const stats = summarize([gen, { ...gen, ttftMs: 10 }, { ...gen, outcome: 'stopped' },
    { ...gen, outcome: 'timeout' }, { ...gen, outcome: 'error' },
    { kind: 'storage', operation: 'commit', ms: 354, success: false },
    { kind: 'storage', operation: 'commit', ms: 6, success: true }]);
  assert.equal(stats.medianTtftMs, 20);
  assert.equal(stats.medianSaveMs, 6);
  assert.deepEqual([stats.completed, stats.stopped, stats.timeouts, stats.errors, stats.storageFailures], [2, 1, 1, 1, 1]);
});

test('bounded TXT/JSON diagnostics export excludes the prompt and model output', () => {
  const { log, report } = createMetrics();
  report({
    outcome: 'completed', timing: timings, prior: undefined, exactTokens: undefined,
    generation: { ...meta('private-id'), roomId: 'room', branchId: 'root', state: 'completed',
      nativeEnd: 'confirmed', request: [{ role: 'user', content: 'secret prompt' }], raw: 'secret result', error: null },
  });
  for (const format of ['txt', 'json']) {
    assert.doesNotMatch(log.export(format), /secret prompt|secret result|private-id/);
  }
  assert.match(log.export('txt'), /KVキャッシュ命中率は未取得/);
  const bounded = new DiagnosticsLog();
  for (let i = 1; i <= 120; i++) bounded.record({ ...generationMetric(input), inputChars: i });
  const json = bounded.export('json');
  const rows = JSON.parse(json).rows;
  assert.equal(rows.length, 100);
  assert.equal(rows[0].inputChars, 21);
  assert.ok(Buffer.byteLength(json) < 64 * 1024);
  bounded.clear();
  assert.equal(bounded.snapshot().rows.length, 0);
});

test('storage observer measures success and errors without recording data or replacing the outcome', async () => {
  const events = [];
  let time = 0;
  const storage = measureStorage(new MemoryStorage(), entry => events.push(entry), () => time += 5);
  await storage.load();
  await assert.rejects(storage.load(99), /Revision/);
  assert.deepEqual(events, [
    { kind: 'storage', operation: 'load', ms: 5, success: true },
    { kind: 'storage', operation: 'load', ms: 5, success: false },
  ]);
});

test('prompt comparisons isolate chat from probes, exclude narration-only attribution and never export prose', () => {
  const log = new DiagnosticsLog();
  const probe = generationMetric(input);
  const chat = { ...probe, variant: 'name', preset: 'fast', validFormat: true, identified: true,
    clean: true, violation: false, suspected: false };
  log.record(probe);
  log.record(chat);
  log.record({ ...chat, identified: null, suspected: true, clean: false });
  log.record({ ...chat, identified: false, clean: false, validFormat: false });
  log.record({ ...chat, variant: 'number', violation: true, clean: false });
  const report = JSON.parse(log.export('json'));
  assert.equal(report.comparisons.length, 2);
  assert.equal(report.comparisons[0].count, 3);
  assert.equal(report.comparisons[0].speakerRate, 0.5);
  assert.equal(report.comparisons[0].cleanRate, 1/3);
  assert.equal(report.comparisons[0].formatRate, 2/3);
  assert.equal(report.comparisons[1].violations, 1);
  assert.match(log.export('txt'), /condition=name\/fast/);
  assert.doesNotMatch(log.export('json'), /固定|雨🌧/);
});
