import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SQLiteComparisons } from '../src/adapters/sqlite-comparisons.ts';
import { ComparisonRuns } from '../src/application/comparison-runs.ts';
import { ComparisonRunner } from '../src/application/comparison-runner.ts';
import { emptyHost } from '../src/application/comparison-record.ts';
import { samplerChanges, samplerHost } from '../src/application/comparison-sampler.ts';
import { parseRoleplay } from '../src/llm/roleplay-output.ts';
import { comparisonScenarios } from '../src/diagnostics/comparison-scenarios.ts';
import { pairs } from '../src/application/comparison-report.ts';
import { comparisonFile } from '../src/application/comparison-export.ts';
import { story } from './domain-fixture.js';
import { Chat } from '../src/application/chat.ts';
import { ChatGeneration } from '../src/application/chat-generation.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';

const reply = (content = 'C1: おはようございます。') => ({ terminal: 'confirmed', content });
function setup(t, stream = async () => reply()) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const port = new SQLiteComparisons(async (query, params = []) => {
    const statement = db.prepare(query);
    if (query.startsWith('SELECT')) return statement.all(...params);
    statement.run(...params);
    return [];
  });
  const requests = [];
  const bridge = { connection: () => 'layla-bridge', stream(request, receive, signal) {
    requests.push(request);
    return stream(requests.length, receive, signal);
  } };
  const stats = { writes: 0, bytes: 0, max: 0, times: [] };
  const store = {
    read: () => port.read(),
    async replace(revision, operation, payload) {
      const start = performance.now();
      const bytes = Buffer.byteLength(payload);
      stats.writes++;
      stats.bytes += bytes;
      stats.max = Math.max(stats.max, bytes);
      await port.replace(revision, operation, payload);
      stats.times.push(performance.now() - start);
    },
  };
  async function open() {
    const normal = new Saves(new MemoryStorage());
    const runs = new ComparisonRuns(store, normal);
    await normal.open();
    await runs.open();
    return { runs, runner: new ComparisonRunner(runs, bridge), normal };
  }
  return { open, requests, stats, store, db };
}

test('detailed trial runs 125 independent generations with repeatable requests and bounded room count', async t => {
  const { open, requests, stats } = setup(t, async () => reply('C1: ' + '風'.repeat(400)));
  const { runs, runner, normal } = await open();
  const start = performance.now();
  const id = await runs.prepare('detailed', 'harbor', 'harbor-dialogue');
  assert.equal(runs.trials()[0].steps.length, 125);
  assert.equal(requests.length, 0);
  await runner.play(id, true);
  const elapsed = performance.now() - start;
  const saved = (await open()).runs.trials()[0];
  assert.equal(saved.state, 'completed');
  assert.equal(saved.results.length, 125);
  const report = (await open()).runs.report();
  assert.equal(report.summaries[0].success.n, 125);
  assert.equal(report.summaries[0].saveMs.n, 125);
  assert.equal(report.summaries[0].ttftMs.n, 125);
  assert.equal(JSON.parse(comparisonFile(report, 'json').content).trials.length, 125);
  assert.ok(report.trials.every(r => r.writes.length === 4 && r.saveMs >= 0));
  assert.equal(requests.length, 125);
  assert.equal(runs.list().length, 5);
  assert.equal(new Set(requests.map(row => JSON.stringify(row))).size, 25);
  for (let i = 25; i < 125; i++) assert.deepEqual(requests[i], requests[i % 25]);
  assert.equal(normal.revision, 0);
  const times = stats.times.sort((a, b) => a - b);
  t.diagnostic(JSON.stringify({ elapsedMs: Math.round(elapsed), writes: stats.writes,
    totalBytes: stats.bytes, maxBytes: stats.max, sqliteP95ms: times[Math.floor(times.length * .95)] }));
});

test('standard pauses after a saved result, requires manual resume, and retains errors and role violations', async t => {
  const { open, requests } = setup(t, async n => n === 1 ? reply('C3: 私も行きます。') :
    n === 2 ? { terminal: 'confirmed', incomplete: true, content: '途中' } : reply());
  const { runs, runner } = await open();
  const id = await runs.prepare('standard', 'archive', 'archive-free');
  await assert.rejects(runner.play(id, false));
  const play = runner.play(id, true, () => runner.pause());
  await assert.rejects(runner.play(id, true));
  await assert.rejects(runs.reset());
  await play;
  const fresh = await open();
  assert.equal(requests.length, 1);
  const saved = fresh.runs.trials()[0];
  assert.equal(saved.state, 'paused');
  assert.ok(saved.results[0].issues.includes('control'));
  await assert.rejects(fresh.runner.play(id, false));
  await assert.rejects(fresh.runs.withRoom(saved.steps[0].roomId, async () => {}));
  saved.settings.format = 'name';
  await fresh.runner.play(id, true);
  assert.equal(requests.length, 25);
  const final = fresh.runs.trials()[0];
  assert.equal(final.results[1].outcome, 'failed');
  assert.equal(final.results[1].raw, '途中');
  assert.equal(final.settings.format, 'number');
  await assert.rejects(fresh.runner.play(id, true));
});

test('manual stop blocks later requests through reload until host restart, then resumes at next repetition', async t => {
  const started = Promise.withResolvers();
  const { open, requests } = setup(t, async (n, receive, signal) => {
    if (n !== 1) return reply();
    receive({ type: 'content', delta: 'C1: 途中' });
    started.resolve();
    await new Promise(resolve => signal.addEventListener('abort', resolve));
    return { terminal: 'unknown', content: '途中' };
  });
  const { runs, runner } = await open();
  const id = await runs.prepare('quick', 'harbor', 'harbor-action');
  const task = runner.play(id, true);
  await started.promise;
  runner.stop();
  await task;
  const fresh = await open();
  assert.equal(fresh.runs.trials()[0].results[0].outcome, 'stopped');
  await assert.rejects(fresh.runner.play(id, true));
  await assert.rejects(fresh.runs.reset());
  assert.equal(requests.length, 1);
  await fresh.runs.confirmHostRestart();
  await fresh.runner.play(id, true);
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[1], requests[0]);
  assert.deepEqual(requests[2], requests[0]);
});

test('a crash during dispatch never replays the interrupted request or starts without consent', async t => {
  const started = Promise.withResolvers();
  const { open, requests } = setup(t, async n => {
    if (n === 1) { started.resolve(); return new Promise(() => {}); }
    return reply();
  });
  const original = await open();
  const id = await original.runs.prepare('quick', 'bindery', 'bindery-free');
  const abandoned = original.runner.play(id, true);
  await started.promise;
  const fresh = await open();
  assert.equal(fresh.runs.trials()[0].state, 'paused');
  const prior = fresh.runs.report();
  assert.equal(prior.trials[0].provisional, true);
  assert.equal(prior.summaries[0].interrupted, 1);
  assert.equal(prior.summaries[0].unexecuted, 2);
  await assert.rejects(fresh.runner.play(id, true));
  assert.equal(requests.length, 1);
  await fresh.runs.confirmHostRestart();
  await assert.rejects(fresh.runner.play(id, false));
  await fresh.runner.play(id, true);
  assert.equal(requests.length, 3);
  assert.deepEqual(fresh.runs.trials()[0].results.map(row => row.outcome), ['interrupted', 'completed', 'completed']);
  original.runner.stop();
  await assert.rejects(abandoned);
});

for (const phase of ['input', 'candidate', 'advance']) {
  test('save failure at ' + phase + ' suspends the series without dispatching a duplicate', async t => {
    const { open, requests, store } = setup(t);
    const { runs, runner } = await open();
    const id = await runs.prepare('quick', 'reunion', 'reunion-direction');
    const replace = store.replace;
    let injected = false;
    store.replace = async (revision, op, payload) => {
      const { runs: [item], batches: [plan] } = JSON.parse(payload);
      const shouldFail = phase === 'input' ? item.data.messages.length > 0 :
        phase === 'candidate' ? item.data.generations[0]?.state === 'completed' : plan.results.length > 0;
      if (shouldFail && !injected) {
        injected = true;
        if (phase !== 'input') await replace(revision, op, payload);
        throw new Error('acknowledgement lost');
      }
      await replace(revision, op, payload);
    };
    await assert.rejects(runner.play(id, true));
    assert.equal(runs.needsRetry, true);
    assert.equal(requests.length, phase === 'input' ? 0 : 1);
    await assert.rejects(runner.play(id, true));
    if (phase === 'candidate') {
      const restored = await open();
      await restored.runner.play(id, true);
      assert.equal(restored.runs.trials()[0].results.length, 3);
    } else {
      await runs.retry();
      await runner.play(id, true);
      assert.equal(runs.trials()[0].results.length, 3);
    }
    assert.equal(requests.length, 3);
  });
}

test('a single selected input is sent once, early finish is permanent, and incompatible conditions cannot resume', async t => {
  const { open, requests, db } = setup(t);
  const { runs, runner } = await open();
  const id = await runs.prepare('single', 'festival', 'festival-thought');
  await runner.play(id, true);
  assert.equal(requests.length, 1);
  assert.match(requests[0].at(-1).content, /心理（人物4）/);
  const second = await runs.prepare('quick', 'archive', 'archive-action');
  await runner.play(second, true, () => runner.pause());
  await runs.end(second);
  const fresh = await open();
  await assert.rejects(fresh.runner.play(second, true));
  assert.equal(fresh.runs.trials()[1].state, 'ended');
  const third = await fresh.runs.prepare('quick', 'archive', 'archive-action');
  const payload = JSON.parse(db.prepare('SELECT payload FROM tnv2_comparisons').get().payload);
  payload.batches[2].settings.context = 4096;
  db.prepare('UPDATE tnv2_comparisons SET payload=?').run(JSON.stringify(payload));
  await assert.rejects((await open()).runner.play(third, true), /試験条件/);
  assert.equal(requests.length, 2);
});

test('pause before dispatch sends nothing, and the single trial matches an ordinary chat preview', async t => {
  const { open, requests } = setup(t);
  const { runs, runner } = await open();
  const id = await runs.prepare('single', 'archive', 'archive-dialogue');
  const task = runner.play(id, true);
  runner.pause();
  await task;
  assert.equal(requests.length, 0);
  const roomId = await runs.create('archive');
  const expected = await runs.withRoom(roomId, async (saves, scope) => {
    const input = runs.read(roomId).inputs[0];
    await new Chat(saves).confirm({ ...scope, id: 'ordinary', actorId: input.actorId, mode: input.mode, text: input.body });
    return new ChatGeneration({}, saves).preview(scope).request;
  });
  await runner.play(id, true);
  assert.deepEqual(requests, [expected]);
});

test('loading a version-one test archive keeps its rooms when creating and reopening a version-two plan', async t => {
  const { open, db } = setup(t);
  const original = await open();
  const standalone = await original.runs.create('archive');
  const room = original.runs.read(standalone);
  db.prepare('UPDATE tnv2_comparisons SET payload=?').run(JSON.stringify({ version: 1, runs: [room] }));
  const migrated = await open();
  assert.deepEqual(migrated.runs.trials(), []);
  await migrated.runs.prepare('standard', 'harbor', 'harbor-free');
  const fresh = await open();
  assert.deepEqual(fresh.runs.read(standalone), room);
  assert.equal(fresh.runs.trials()[0].steps.length, 25);
});

test('host metadata is frozen without changing generation and ratings persist only in comparison storage', async t => {
  const { open, requests } = setup(t, async () => ({ ...reply('C1: 港の朝🌊'), sdkFinish: 'stop' }));
  const { runs, runner, normal } = await open();
  normal.edit(data => Object.assign(data, story()));
  await normal.flush();
  const host = { ...emptyHost(), model: 'Model', temperature: 0, hostContext: 32768 };
  for (const temp of [0, 0.7]) {
    host.temperature = temp;
    const id = await runs.prepare('quick', 'harbor', 'harbor-dialogue', host);
    await runner.play(id, true);
  }
  assert.deepEqual(requests[0], requests[3]);
  const report = runs.report();
  assert.equal(report.trials[0].stopReason, 'SDK/stop');
  assert.equal(report.trials[0].identified, true);
  assert.equal(report.trials[0].tokensPerSecond, null);
  assert.equal(report.conditions[0].host.temperature, 0);
  assert.equal(report.conditions[1].host.temperature, 0.7);
  assert.equal(report.conditions[0].settings.context, 8192);
  assert.equal(report.conditions[0].host.hostContext, 32768);
  for (const format of ['md', 'json', 'csv']) {
    assert.doesNotMatch(comparisonFile(report, format).content, /こんにちは🎆|花火🎆|別の表現/);
  }
  const a = { batch: 0, step: 0 };
  const b = { batch: 1, step: 0 };
  const choices = ['A', 'B', 'skip', 'A', 'tie', 'B'];
  await assert.rejects(runs.rate({ a, b, choices: [] }));
  await assert.rejects(runs.rate({ a, b: { batch: 0, step: 1 }, choices }));
  await runs.rate({ a, b, choices });
  const fresh = (await open()).runs;
  await assert.rejects(fresh.rate({ a: b, b: a, choices }));
  assert.deepEqual(fresh.report().ratings, [{ a, b, choices }]);
  await fresh.reset();
  assert.deepEqual((await open()).runs.report().ratings, []);
});

test('legacy v2 comparison history retains raw outcomes with unavailable timings and cannot mix builds', async t => {
  const { open, db } = setup(t);
  const { runs, runner } = await open();
  const id = await runs.prepare('quick', 'harbor', 'harbor-dialogue');
  await runner.play(id, true, () => runner.pause());
  const payload = JSON.parse(db.prepare('SELECT payload FROM tnv2_comparisons').get().payload);
  payload.version = 2;
  delete payload.ratings;
  const [plan] = payload.batches;
  delete plan.host;
  delete plan.settings.commit;
  delete plan.settings.promptVersion;
  delete plan.settings.inputVersion;
  delete plan.settings.stopVersion;
  delete plan.results[0].evaluation;
  delete plan.results[0].human;
  delete plan.results[0].first;
  plan.settings.protocol = 'A-1-3.1';
  delete plan.results[0].metrics;
  delete plan.results[0].saves;
  db.prepare('UPDATE tnv2_comparisons SET payload=?').run(JSON.stringify(payload));
  const fresh = await open();
  const report = fresh.runs.report();
  assert.equal(report.trials[0].raw, reply().content);
  assert.equal(report.trials[0].saveMs, null);
  assert.equal(report.trials[0].ttftMs, null);
  assert.equal(report.conditions[0].settings.commit, null);
  await assert.rejects(fresh.runner.play(id, true), /試験条件/);
  await fresh.runs.end(id);
  assert.equal((await open()).runs.report().trials[0].raw, reply().content);
});

test('SDK version is preferred, falls back to manual and a changed SDK-reported host blocks resume', async t => {
  const { open } = setup(t);
  const { runs } = await open();
  let version;
  let calls = 0;
  const runner = new ComparisonRunner(runs, {
    connection: () => 'layla-bridge', stream: async () => { calls++; return reply(); },
    laylaVersion: async () => { if (!version) throw new Error('offline'); return version; },
  });
  const manual = { ...emptyHost(), layla: '7.7.1' };
  assert.equal((await runner.register(manual)).laylaSource, '手動');
  version = '7.8.1';
  const host = await runner.register(manual);
  assert.equal(host.layla, version);
  assert.equal(host.laylaSource, 'SDK');
  const id = await runs.prepare('quick', 'harbor', 'harbor-dialogue', host);
  await runner.play(id, true, () => runner.pause());
  version = '7.9.0';
  await assert.rejects(runner.play(id, true), /Layla版/);
  assert.equal(calls, 1);
});

test('v3 original raw, timing and suspect verdict survive migration, human correction and reopening', async t => {
  const raw = 'T1: （律がどちらを選ぶのか。…）';
  const { open, db } = setup(t, async () => reply(raw));
  const { runs, runner } = await open();
  const id = await runs.prepare('single', 'bindery', 'bindery-action');
  await runner.play(id, true);
  const payload = JSON.parse(db.prepare('SELECT payload FROM tnv2_comparisons').get().payload);
  const plan = payload.batches[0];
  const row = plan.results[0];
  assert.equal(row.evaluation.flags.suspect, false);
  assert.ok(!row.issues.includes('suspect'));
  payload.version = 3;
  plan.settings.protocol = 'A-1-4.1';
  delete plan.settings.promptVersion;
  delete plan.settings.inputVersion;
  delete plan.settings.stopVersion;
  for (const key of ['nThreads', 'nBatch', 'repeatLastN', 'frequencyPenalty', 'presencePenalty', 'dryRange', 'dryBase',
    'dryAllowed', 'dynamicRange', 'dynamicExponent', 'typicalP']) delete plan.host[key];
  delete row.evaluation;
  delete row.human;
  delete row.first;
  row.issues = ['suspect'];
  db.prepare('UPDATE tnv2_comparisons SET payload=?').run(JSON.stringify(payload));
  const upgraded = (await open()).runs;
  const old = upgraded.report().trials[0];
  assert.equal(old.suspected, true);
  assert.equal(old.original, null);
  assert.equal(old.reevaluation.flags.suspect, false);
  assert.equal(old.first, null);
  assert.equal(old.ttftMs, row.metrics.ttftMs);
  const human = { control: null, suspect: false, language: null, thought: null, meta: null, mixed: null,
    identity: null, direction: null, narration: null, unnatural: 0 };
  await assert.rejects(upgraded.review(id, 0, { ...human, notes: 'private' }));
  await upgraded.review(id, 0, human);
  const fresh = (await open()).runs;
  const stored = fresh.trials()[0].results[0];
  assert.deepEqual(stored.metrics, row.metrics);
  assert.deepEqual(stored.issues, ['suspect']);
  assert.equal(stored.raw, raw);
  assert.deepEqual(stored.human, human);
  const report = fresh.report();
  assert.deepEqual(report.trials[0].originalDifferences, ['suspect']);
  assert.deepEqual(report.trials[0].discrepancies, []);
  assert.equal(report.summaries[0].reevaluated, 1);
  assert.equal(report.summaries[0].firstTtftMs.n, 0);
  assert.equal(report.summaries[0].continuousTtftMs.n, 0);
});

test('harbor versions, sampler records and per-play TTFT separation survive restart', async t => {
  const { open, requests } = setup(t);
  const { runs, runner } = await open();
  const host = { ...emptyHost(), model: 'test', dryRange: 1024, dryAllowed: 2,
    dynamicRange: 0.5, nBatch: 64, maxTokens: -1 };
  const old = await runs.prepare('single', 'harbor', 'harbor-free', host, 1);
  await runner.play(old, true);
  const fresh = await runs.prepare('quick', 'harbor', 'harbor-free', host);
  await runner.play(fresh, true, () => runner.pause());
  const resumed = await open();
  await assert.rejects(resumed.runner.play(fresh, false));
  await resumed.runner.play(fresh, true);
  const report = (await open()).runs.report();
  assert.deepEqual(report.conditions.map(c => c.dataVersion), [1, 2]);
  assert.deepEqual(report.conditions[1].host, host);
  assert.deepEqual(report.trials.map(r => r.first), [true, true, true, false]);
  const group = report.summaries.find(s => s.condition === 'C2' && s.by === 'all');
  assert.equal(group.firstTtftMs.n, 2);
  assert.equal(group.continuousTtftMs.n, 1);
  assert.notDeepEqual(requests[0], requests[1]);
  assert.deepEqual(requests[1], requests[2]);
});

test('sampler presets differ by one value and transition guidance reverses the prior change', () => {
  const a = { ...emptyHost(), model: 'Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-Q4_K_M.gguf',
    quantization: 'Q4_K_M', temperature: 0.82, dynamicRange: 0.5, topP: 1, topK: 40, minP: 0.1,
    hostContext: 16384, repeatPenalty: 1.03, dryMultiplier: 0.8, dryBase: 1.75, dryAllowed: 2,
    repeatLastN: 512, dryRange: 1024, nThreads: 0, nBatch: 64, maxTokens: -1 };
  assert.deepEqual(samplerHost('A'), a);
  assert.deepEqual(samplerHost('B'), { ...a, dryMultiplier: 0 });
  assert.deepEqual(samplerHost('C'), { ...a, dynamicRange: 0 });
  assert.equal(samplerChanges('A', 'A'), '変更なし');
  assert.equal(samplerChanges('B', 'C'), 'DRY multiplier → 0.8 ／ 動的温度範囲 → 0');
  assert.equal(samplerChanges('C', 'A'), '動的温度範囲 → 0.5');
  assert.equal(samplerChanges('B', 'A'), 'DRY multiplier → 0.8');
});

test('24 focused trials use identical requests and fixed versions, with matched blind comparisons and separate exports', async t => {
  const { open, requests } = setup(t);
  let { runs, runner } = await open();
  await assert.rejects(runs.prepare('B', '', '', samplerHost('A')), /記録条件/);
  assert.equal(runs.trials().length, 0);
  for (const key of ['A', 'B', 'C']) {
    const id = await runs.prepare(key, 'other', 'other', await runner.register(samplerHost(key)), 1);
    await assert.rejects(runner.play(id, false), /確認/);
    await runner.play(id, true, () => { if (requests.length === 2) runner.pause(); });
    if (key === 'A') {
      assert.equal(requests.length, 2);
      ({ runs, runner } = await open());
      await runner.play(id, true);
    }
  }
  assert.equal(requests.length, 24);
  assert.equal(new Set(requests.map(r => JSON.stringify(r))).size, 4);
  requests.forEach((r, i) => assert.deepEqual(r, requests[i % 4]));
  const report = runs.report();
  assert.deepEqual(report.conditions.map(c => c.sampler), ['A', 'B', 'C']);
  assert.ok(report.conditions.every(c => c.settings.context === 8192 && c.host.nThreads === 0 && c.host.seed === null));
  const inputs = ['harbor-dialogue', 'harbor-free', 'bindery-action', 'festival-free'];
  report.trials.forEach((row, i) => {
    assert.equal(row.input, inputs[i % 4]);
    assert.equal(row.scenarioVersion, i % 4 < 2 ? 2 : 1);
    assert.equal(row.repetition, i % 8 < 4 ? 1 : 2);
    assert.equal(row.outcome, 'completed');
  });
  assert.equal([...pairs(report)].length, 24);
  const choices = ['B', 'skip', 'skip', 'skip', 'tie', 'skip'];
  const a = { batch: 0, step: 0 };
  await assert.rejects(runs.rate({ a, b: { batch: 1, step: 4 }, choices }));
  await runs.rate({ a, b: { batch: 1, step: 0 }, choices });
  const final = (await open()).runs.report();
  const totals = final.summaries.filter(s => s.by === 'all');
  assert.deepEqual(totals.map(s => s.planned), [8, 8, 8]);
  assert.deepEqual(totals.map(s => s.preferences[0].wins), [0, 1, 0]);
  assert.deepEqual(totals.map(s => s.preferences[1].ties), [1, 1, 0]);
  for (const format of ['md', 'json', 'csv']) {
    const text = comparisonFile(final, format).content;
    for (const key of ['A', 'B', 'C']) assert.ok(text.includes('重点 ' + key));
    assert.match(text, /日本語の自然さ/);
    assert.match(text, /冗長性の少なさ/);
  }
});

test('A-1-7 v4 history keeps original results, unknown threads and separate conditions after focused preparation', async t => {
  const { db, open } = setup(t);
  const { runs, runner } = await open();
  const id = await runs.prepare('single', 'harbor', 'harbor-free', samplerHost('A'));
  await runner.play(id, true);
  const archived = JSON.parse(db.prepare('SELECT payload FROM tnv2_comparisons').get().payload);
  archived.version = 4;
  const plan = archived.batches[0];
  delete plan.host.nThreads;
  plan.settings.protocol = 'A-1-7.1';
  db.prepare('UPDATE tnv2_comparisons SET payload=?').run(JSON.stringify(archived));
  const next = (await open()).runs;
  await next.prepare('A', '', '');
  const final = (await open()).runs;
  assert.deepEqual(final.trials()[0].results, plan.results);
  assert.deepEqual(final.report().conditions.map(c => c.host.nThreads), [null, 0]);
  assert.deepEqual(final.report().conditions.map(c => c.sampler), [null, 'A']);
});

test('matched harbor format comparison uses ordinary generation and keeps host, user input and repeats aligned through restart', async t => {
  const { open, requests } = setup(t, async n => reply(n <= 3 ? 'C1: 藍さん、どうしますか？' :
    n === 4 ? '藍「私も行きます」' : '凪は藍に地図を見せた。\n凪「藍さん、どうしますか？」'));
  const { runs, runner } = await open();
  await assert.rejects(runs.prepare('contrast', 'harbor', 'harbor-dialogue', samplerHost('A'), 2, 'natural'));
  for (const format of ['number', 'natural']) {
    const id = await runs.prepare('contrast', '', '', undefined, 1, format);
    await runner.play(id, true);
  }
  const report = (await open()).runs.report();
  assert.equal(requests.length, 6);
  assert.deepEqual(requests[0].slice(1), requests[3].slice(1));
  assert.equal(requests[0].at(-1).content, '台詞（人物3）\n霧が濃いので、まず道順を確認しませんか？');
  assert.match(requests[0][0].content, /C1:/);
  assert.doesNotMatch(requests[3][0].content, /[ACT]\d+:|N: /);
  assert.deepEqual(report.conditions.map(c => c.host), [samplerHost('B'), samplerHost('B')]);
  assert.deepEqual(report.conditions.map(c => c.settings.format), ['number', 'natural']);
  assert.deepEqual(report.conditions.map(c => c.settings.promptVersion), ['R11', 'A-2-1.1']);
  assert.ok(report.trials.every(r => r.input === 'harbor-dialogue' && r.scenarioVersion === 2 && r.validFormat));
  assert.deepEqual(report.summaries.filter(r => r.by === 'all').map(s => s.violation.count), [0, 1]);
  assert.equal(report.trials[3].human, null);
  assert.equal(report.trials[3].original.flags.control, true);
  assert.equal(report.trials[4].suspected, false);
  const matched = [...pairs(report)];
  assert.equal(matched.length, 3);
  assert.ok(matched.every(([a, b]) => a.repetition === b.repetition));
  report.conditions[0].host.layla = '7.8.1';
  assert.equal([...pairs(report)].length, 0);
  for (const ext of ['md', 'csv', 'json']) assert.match(comparisonFile(report, ext).content, /natural/);
});

test('natural archive fixture has the same dialogue history without numbered assistant examples', async t => {
  const { open, requests } = setup(t, async () => reply('朝の光が差し込んだ。'));
  const { runs, runner } = await open();
  for (const format of ['number', 'natural']) {
    const id = await runs.prepare('single', 'archive', 'archive-action', undefined, 2, format);
    await runner.play(id, true);
  }
  const byRole = (i, role) => requests[i].filter(m => m.role === role).map(m => m.content);
  assert.deepEqual(byRole(0, 'user').slice(0, -1), byRole(1, 'user').slice(0, -1));
  assert.match(byRole(0, 'user').at(-1), /^行動（人物/);
  assert.match(byRole(1, 'user').at(-1), /実行済みの行動/);
  assert.equal(byRole(0, 'user').at(-1).split('\n')[1], byRole(1, 'user').at(-1).split('\n')[1]);
  assert.ok(byRole(1, 'assistant').length);
  const { snapshot } = comparisonScenarios(2).find(scene => scene.id === 'archive');
  const decode = (text, format) => {
    const result = parseRoleplay(snapshot, text, true, format);
    assert.deepEqual(result.issues, []);
    return result.items[0].part;
  };
  assert.deepEqual(byRole(0, 'assistant').map(text => decode(text, 1)),
    byRole(1, 'assistant').map(text => decode(text, 3)));
});

test('A-2-2 input comparison aligns ten natural requests, human corrections and matched pairs through pause and reload', async t => {
  const { open, requests } = setup(t, async n => reply(n === 3 ? '凪「近道はまだ濡れていますよ」' :
    n === 4 ? '凪「藍に話しかけてから、返事を待ってください」' : '凪「藍さん、どの道にしますか？」'));
  let { runs, runner } = await open();
  const older = await runs.prepare('inputLegacy', '', '');
  await runner.play(older, true);
  const original = runs.trials()[0];
  const current = await runs.prepare('inputCurrent', 'archive', 'wrong', undefined, 1, 'number');
  await runner.play(current, true, () => { if (requests.length === 7) runner.pause(); });
  ({ runs, runner } = await open());
  assert.equal(requests.length, 7);
  await runner.play(current, true);
  assert.equal(requests.length, 10);
  assert.deepEqual(original, runs.trials()[0]);
  const report = runs.report();
  const order = ['dialogue', 'action', 'thought', 'direction', 'free'];
  assert.deepEqual(report.trials.map(t => t.inputMode), [...order, ...order]);
  assert.deepEqual(report.conditions.map(c => c.settings.inputVersion), ['R11', 'A-2-2.1']);
  assert.ok(report.conditions.every(c => c.settings.format === 'natural' && c.settings.promptVersion === 'A-2-1.1'));
  assert.deepEqual(report.conditions.map(c => c.host), [samplerHost('B'), samplerHost('B')]);
  assert.ok(report.trials.every(t => t.scenarioVersion === 2 && t.human === null && t.original.version === 'A-2-2.1'));
  assert.ok(requests.every(r => r.length === 2 && r[0].content === requests[0][0].content));
  for (let i = 0; i < 5; i++) {
    assert.notDeepEqual(requests[i][1], requests[i + 5][1]);
    assert.equal(report.trials[i].body, report.trials[i + 5].body);
    assert.ok(requests[i + 5][1].content.includes(report.trials[i].body));
  }
  assert.equal(report.trials[2].original.flags.thought, true);
  assert.equal(report.trials[3].original.flags.direction, true);
  assert.equal(report.trials[7].original.flags.thought, false);
  assert.equal(report.trials[8].original.flags.direction, false);
  assert.equal([...pairs(report)].length, 5);
  const manual = Object.fromEntries(Object.keys(report.trials[2].original.flags).map(k => [k, null]));
  await runs.review(older, 2, { ...manual, unnatural: null, thought: false });
  const fresh = (await open()).runs.report();
  assert.deepEqual(fresh.trials[2].original, report.trials[2].original);
  assert.deepEqual(fresh.trials[2].discrepancies, ['thought']);
  for (const ext of ['md', 'json', 'csv']) {
    const text = comparisonFile(fresh, ext).content;
    assert.match(text, /旧入力 R11/);
    assert.match(text, /新入力 A-2-2.1/);
  }
  fresh.conditions[1].host.layla = '7.9.1';
  assert.equal([...pairs(fresh)].length, 0);
});

test('A-2-3 stop trials preserve ten matching payloads, raw and retained judgements, manual flags and paired review', async t => {
  const first = '凪「藍さん、どうしますか？」';
  const rest = '\n海斗「出発します」\n藍「はい」';
  let cancels = 0;
  const { open, requests } = setup(t, async (_, receive) => {
    for (const delta of [first, rest]) receive({ type: 'content', delta, requestStop: () => { cancels++; return true; } });
    return { ...reply(first + rest), sdkFinish: 'stop' };
  });
  const { runs, runner } = await open();
  for (const key of ['stopLegacy', 'stopCurrent']) await runner.play(await runs.prepare(key, '', ''), true);
  assert.equal(requests.length, 10);
  assert.deepEqual(requests.slice(0, 5), requests.slice(5));
  assert.equal(cancels, 5);
  const report = (await open()).runs.report();
  assert.deepEqual(report.conditions.map(c => c.settings.stopVersion), ['R11', 'A-2-3.1']);
  assert.ok(report.conditions.every(c => c.settings.inputVersion === 'A-2-2.1' && c.settings.promptVersion === 'A-2-1.1' &&
    c.host.dryMultiplier === 0 && c.host.dynamicRange === 0.5));
  assert.ok(report.trials.every(r => r.outcome === 'completed' && r.original.flags.control));
  assert.ok(report.trials.slice(0, 5).every(r => r.original.flags.keptControl && r.original.flags.continued));
  assert.ok(report.trials.slice(5).every(r => !r.original.flags.keptControl && !r.original.flags.continued && r.stop.kept === first));
  assert.equal([...pairs(report)].length, 5);
  const summary = report.summaries.find(s => s.by === 'all' && s.condition === report.conditions[1].name);
  assert.equal(summary.requested.count, 5);
  assert.equal(summary.endedAfterRequest.n, 5);
  assert.equal(summary.automatic.count, 5);
  const manual = Object.fromEntries(Object.keys(report.trials[5].original.flags).map(key => [key, null]));
  await runs.review(runs.trials()[1].id, 0, { ...manual, falseStop: false, abrupt: false, poorReturn: false, unnatural: null });
  const saved = (await open()).runs.report();
  assert.equal(saved.trials[5].human.falseStop, false);
  assert.equal(saved.trials[5].original.flags.falseStop, null);
  for (const format of ['md','csv','json']) assert.match(comparisonFile(saved, format).content, /A-2-3.1/);
});

test('A-2-4 prompt pilot freezes everything except instructions, persists counts and pairs only matching trials', async t => {
  const { open, requests } = setup(t, async () => reply('凪「雾が濃いですね🌊」'));
  const { runs, runner } = await open();
  await assert.rejects(runs.prepare('promptCurrent', '', '', samplerHost('A')));
  for (const mode of ['promptLegacy', 'promptCurrent']) {
    const id = await runs.prepare(mode, 'other', '', undefined, 1, 'number');
    await runner.play(id, true);
  }
  const fresh = (await open()).runs;
  const report = fresh.report();
  assert.equal(requests.length, 10);
  const [older, newer] = report.conditions;
  assert.equal(older.settings.promptVersion, 'A-2-1.1');
  assert.equal(newer.settings.promptVersion, 'A-2-4.1');
  assert.deepEqual({ ...older.settings, promptVersion: 'A-2-4.1' }, newer.settings);
  assert.deepEqual(older.host, samplerHost('B'));
  assert.deepEqual(older.host, newer.host);
  assert.equal(older.settings.context, 8192);
  assert.equal(older.settings.inputVersion, 'A-2-2.1');
  assert.equal(older.settings.stopVersion, 'A-2-3.1');
  assert.equal(older.settings.format, 'natural');
  const order = ['dialogue','action','thought','direction','free'];
  assert.deepEqual(report.trials.map(row => row.inputMode), [...order, ...order]);
  for (const [i, row] of report.trials.entries()) {
    const request = requests[i];
    assert.equal(row.promptChars, request.reduce((n, m) => n + Array.from(m.content).length, 0));
    assert.equal(row.systemChars, Array.from(request[0].content).length);
    assert.equal(row.exactInputTokens, null);
    assert.equal(row.exactOutputTokens, null);
    assert.equal(row.original.version, 'A-2-3.1');
    assert.equal(row.original.flags.language, false);
    assert.equal(row.reevaluation.version, 'A-2-4.1');
    assert.equal(row.reevaluation.flags.language, true);
    assert.equal(row.stop.version, 'A-2-3.1');
    if (i >= 5) {
      assert.deepEqual(request.slice(1), requests[i - 5].slice(1));
      assert.ok(row.promptChars < report.trials[i - 5].promptChars);
      assert.match(request[0].content, /会話の自然な区切り/);
      assert.doesNotMatch(request[0].content, /書式例/);
    }
  }
  for (const s of report.summaries.filter(row => row.by === 'all')) {
    assert.equal(s.systemChars.n, 5);
    assert.equal(s.reevaluated, 5);
    assert.equal(s.evaluations.find(e => e.key === 'language').auto.count, 5);
  }
  assert.equal([...pairs(report)].length, 5);
  const changed = structuredClone(report);
  changed.conditions[1].host.dynamicRange = 0;
  assert.equal([...pairs(changed)].length, 0);
  const rating = { a: { batch: 0, step: 0 }, b: { batch: 1, step: 0 }, choices: ['A','B','tie','B','A','skip','B','tie'] };
  await fresh.rate(rating);
  const saved = (await open()).runs.report();
  assert.equal(saved.ratings[0].choices[6], 'B');
  assert.equal(saved.summaries[0].preferences.find(p => p.criterion === '会話の自然な進行').losses, 1);
  assert.equal([...pairs(saved)].length, 4);
  for (const ext of ['md','csv','json']) {
    const text = comparisonFile(saved, ext).content;
    assert.match(text, /A-2-4.1/);
    assert.match(text, /プロンプト文字数|promptChars/);
    assert.doesNotMatch(text, /estimatedInputTokens|会話の自然な区切りでユーザー/);
  }
});

test('optional A-2-4 re-evaluation preserves historical text, measurements, human judgements and original verdicts', async t => {
  const { open, requests } = setup(t, async () => reply('凪「雾が出ています」'));
  const { runs, runner } = await open();
  const id = await runs.prepare('stopCurrent', '', '');
  await runner.play(id, true);
  const flags = runs.trials()[0].results[0].evaluation.flags;
  await runs.review(id, 0, { ...flags, language: true, unnatural: 1 });
  const before = runs.trials()[0].results;
  assert.equal(runs.report().trials[0].reevaluation, null);
  await runs.reevaluate(id);
  const fresh = (await open()).runs;
  await fresh.reevaluate(id);
  const after = fresh.trials()[0].results;
  assert.deepEqual(after.map(({ reevaluation, ...rest }) => rest), before);
  assert.equal(after[0].reevaluation.flags.language, true);
  const result = fresh.report().trials[0];
  assert.ok(result.originalDifferences.includes('language'));
  assert.ok(!result.discrepancies.includes('language'));
  assert.equal(requests.length, 5);
});

test('A-2-4.2 matched prompt runs separate strict, recovered, unknown, forbidden and continued lines on disk', async t => {
  const outputs = ['凪\n「地図です」', '凪「はい」\n「行こう」', '藍　\r\n 「はい」',
    '凪「藍さんは？」\n海斗「待てません」\n凪「先へ」', '海斗「僕は待ちます」'];
  const { open, requests } = setup(t, async n => reply(outputs[(n - 1) % 5]));
  const { runs, runner } = await open();
  for (const mode of ['revisionLegacy','revisionCurrent']) {
    const id = await runs.prepare(mode, '', '');
    await runner.play(id, true);
  }
  const report = (await open()).runs.report();
  assert.equal(requests.length, 10);
  const [before, after] = report.conditions;
  assert.equal(before.settings.promptVersion, 'A-2-4.1');
  assert.deepEqual({ ...before.settings, promptVersion: 'A-2-4.2' }, after.settings);
  assert.deepEqual([after.settings.inputVersion, after.settings.stopVersion, after.settings.preset, after.settings.context],
    ['A-2-2.1','A-2-3.1','standard',8192]);
  assert.deepEqual(before.host, samplerHost('B'));
  assert.deepEqual(before.host, after.host);
  assert.equal([...pairs(report)].length, 5);
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(requests[i].slice(1), requests[i+5].slice(1));
    assert.deepEqual(report.trials[i].speakerAnalysis, report.trials[i+5].speakerAnalysis);
    assert.deepEqual(report.trials[i].reevaluation, report.trials[i+5].reevaluation);
  }
  for (const index of [0,5]) {
    const rows = report.trials.slice(index, index + 5);
    assert.deepEqual(rows.map(r => r.raw), outputs);
    assert.ok(rows.every(r => r.reevaluation.version === 'A-2-4.2' && r.speakerAnalysis.version === 'speaker-2'));
    assert.equal(rows[0].validFormat, false);
    assert.equal(rows[0].identified, false);
    assert.equal(rows[0].speakerAnalysis.usableAfterRecovery, true);
    assert.equal(rows[1].speakerAnalysis.parsedIdentified, false);
    assert.equal(rows[2].violation, true);
    assert.equal(rows[2].speakerAnalysis.usableAfterRecovery, false);
    assert.equal(rows[3].reevaluation.flags.direction, true);
    assert.equal(rows[3].reevaluation.flags.continued, true);
  }
  for (const summary of report.summaries.filter(s => s.by === 'all')) {
    assert.equal(summary.validFormat.count, 2);
    assert.equal(summary.identified.count, 2);
    assert.equal(summary.parsedIdentified.count, 4);
    assert.equal(summary.recovered.count, 2);
    assert.deepEqual(summary.usableAfterRecovery, { count: 1, n: 2, percent: 50 });
  }
  for (const ext of ['md','csv','json']) {
    const file = comparisonFile(report, ext).content;
    assert.match(file, /解析後の話者識別|parsedIdentified/);
    assert.match(file, /復元後に採用可能|usableAfterRecovery/);
  }
});

test('A-2-5 runs exactly 75 matched cases across reloads, with separate original and common scores', async t => {
  const { open, requests } = setup(t, async i => reply(i === 6 ? '凪　おはようございます。' :
    i > 6 && i <= 31 ? 'C1: 藍さんは？' : '凪「藍さんは？」'));
  const { runs, runner } = await open();
  await runner.play(await runs.prepare('revisionLegacy', '', ''), true);
  const old = runs.report().trials;
  const b = await runs.prepare('suiteB', '', '', undefined, 1);
  await runner.play(b, true, () => runner.pause());
  const next = await open();
  const play = async mode => next.runner.play(await next.runs.prepare(mode, '', ''), true);
  await play('suiteA');
  await next.runner.play(b, true);
  await play('suiteC');
  await assert.rejects(play('suiteB'), /各条件1回/);
  const final = (await open()).runs;
  const report = final.report();
  assert.deepEqual(report.trials.slice(0,5), old);
  assert.equal(requests.length, 80);
  const rows = report.trials.slice(5);
  const [B,A,C] = report.conditions.slice(1);
  assert.deepEqual([B,A,C].map(c => [c.settings.format,c.settings.promptVersion,c.settings.inputVersion,c.settings.stopVersion]), [
    ['natural','A-2-4.1','A-2-2.1','A-2-3.1'], ['number','R11','R11','R11'], ['natural','A-2-4.2','A-2-2.1','A-2-3.1']]);
  assert.deepEqual(A.host, B.host);
  assert.deepEqual(B.host, C.host);
  assert.equal(new Set(rows.map(r => r.input)).size, 25);
  assert.ok(rows.every((r,i) => r.input === rows[i%25].input && r.reevaluation.version === 'A-2-5.1' && r.stop.sdkEndAt));
  assert.deepEqual(rows.map(r => r.suite.order).sort((a,b) => a-b), Array.from({length:75},(_,i)=>i+1));
  assert.equal(rows[1].suite.order, 27);
  assert.equal(rows[0].speakerAnalysis.strictFormat, true);
  assert.equal(rows[0].validFormat, false);
  assert.equal(rows[0].identified, false);
  assert.deepEqual(rows[0].suite.unquotedLines, [1]);
  assert.equal(rows[25].stop.version, 'R11');
  assert.equal(rows[25].stop.kept, rows[25].raw);
  assert.equal(rows[25].reevaluation.flags.keptControl, false);
  assert.equal(report.summaries.find(s => s.condition === B.name && s.by === 'all').parsedIdentified.n, 25);
  assert.equal([...pairs(report)].length,75);
  await final.rate({a:{batch:1,step:0},b:{batch:2,step:0},choices:Array(8).fill('tie')});
  assert.equal([...pairs((await open()).runs.report())].length,74);
  for(const ext of ['md','csv','json']) assert.match(comparisonFile(report, ext).content, /A-2-5.1/);
  assert.match(comparisonFile(report, 'md').content, /総合比較の実行順/);
});

test('suite rejects changed inference settings before sending', async t => {
  const {open, requests} = setup(t);
  const {runs} = await open();
  await assert.rejects(runs.prepare('suiteA','','',{...samplerHost('B'), temperature:0.4}));
  assert.equal(requests.length,0);
});

test('A-2-6 chains five real prefixes per policy across restart and audits the wire separately from replies', async t => {
  const { open, requests } = setup(t, async i => reply('凪「模擬' + i + '」'));
  const { runs, runner } = await open();
  const p2 = await runs.prepare('P2', '', '');
  await runner.play(p2, true, () => runner.pause());
  const fresh = await open();
  await fresh.runner.play(await fresh.runs.prepare('P1', '', ''), true);
  await fresh.runner.play(p2, true);
  await assert.rejects(fresh.runs.prepare('P1', '', ''), /各条件1回/);
  const report = (await open()).runs.report();
  assert.equal(requests.length,20);
  assert.equal(report.trials.length,20);
  assert.equal([...pairs(report)].length,10);
  assert.equal(report.trials[1].privacy.order,12);
  for (const c of report.conditions) {
    assert.deepEqual([c.settings.format,c.settings.promptVersion,c.settings.inputVersion,c.settings.stopVersion],
      ['natural','A-2-4.1','A-2-2.1','A-2-3.1']);
    assert.deepEqual(c.host,samplerHost('B'));
  }
  for (const [i,row] of report.trials.entries()) {
    const { audit, order, thought, marker, neutralContinuation } = row.privacy;
    const wire = requests[order - 1];
    assert.equal(row.outcome,'completed');
    assert.equal(row.reevaluation.version,'A-2-5.1');
    assert.equal(row.speakerAnalysis.version,'speaker-2');
    assert.equal(row.body,report.trials[i%10].body);
    assert.deepEqual(audit.roles,wire.map(m=>m.role));
    assert.deepEqual(audit.bodyRoles,row.mode==='P2'?[]:['user']);
    assert.deepEqual(audit.markerRoles,audit.bodyRoles);
    assert.equal(wire.some(m=>m.content.includes(thought)),row.mode==='P1');
    assert.equal(wire.some(m=>m.content.includes(marker)),row.mode==='P1');
    if (i%2===0) {
      assert.equal(wire.at(-1).content===neutralContinuation,row.mode==='P2');
      assert.equal(audit.neutral,row.mode==='P2');
    } else {
      assert.equal(audit.priorReply,true);
      assert.equal(audit.publicInput,true);
      assert.deepEqual(wire.at(-2),{role:'assistant',content:report.trials[i-1].stop.kept});
    }
  }
  assert.match(comparisonFile(report,'md').content,/P2の固定進行指示/);
  assert.equal(JSON.parse(comparisonFile(report,'json').content).trials[1].privacy.audit.priorReply,true);
});

test('A-2-6 distinguishes a model guess from an assistant echo and skips an impossible follow-up', async t => {
  const { open,requests }=setup(t,async i=>reply(i===1?'凪「琥珀の木馬です」':i===3?'':'凪「はい」'));
  const {runs,runner}=await open();
  await runner.play(await runs.prepare('P2','',''),true);
  const rows=(await open()).runs.report().trials;
  assert.equal(rows[0].privacy.outputMarker,true);
  assert.deepEqual(rows[0].privacy.audit.markerRoles,[]);
  assert.deepEqual(rows[1].privacy.audit.markerRoles,['assistant']);
  assert.equal(rows[3].privacy.skipped,true);
  assert.equal(rows[3].privacy.audit,null);
  assert.equal(requests.length,9);
});

test('A-3-1 replays ten public inputs twice, preserving order across switches, restarts and manual ratings', async t => {
  const { open, requests } = setup(t, async n => reply(n === 1 ? '凪: おはようございます。' : '凪「試行固有' + n + '」'));
  const { runs, runner, normal } = await open();
  const before = normal.snapshot();
  const s1 = await runs.prepare('S1', '', '');
  await assert.rejects(runner.play(s1, false));
  assert.equal(requests.length, 0);
  await runner.play(s1, true, () => runner.pause());
  assert.equal(runs.trials()[0].results.length, 1);
  assert.deepEqual(normal.snapshot(), before);
  const fresh = await open();
  const s0 = await fresh.runs.prepare('S0', '', '');
  await fresh.runner.play(s0, true);
  await fresh.runner.play(s1, true);
  await assert.rejects(fresh.runs.prepare('S0', '', ''), /各条件1回/);
  assert.deepEqual(fresh.normal.snapshot(), before);
  const report = fresh.runs.report();
  const [off, baseline] = report.conditions;
  assert.deepEqual(baseline.host, samplerHost('B'));
  assert.deepEqual(off.host, { ...baseline.host, dynamicRange: 0 });
  assert.deepEqual(off.settings, baseline.settings);
  const { format, preset, context, promptVersion, stopVersion, inputVersion } = off.settings;
  assert.deepEqual([format, preset, context, promptVersion, stopVersion, inputVersion],
    ['natural', 'standard', 8192, 'A-2-4.1', 'A-2-3.1', 'A-2-2.1']);
  const inputs = ['harbor-dialogue','harbor-free','bindery-dialogue','bindery-direction','festival-dialogue',
    'festival-direction','archive-dialogue','archive-action','reunion-dialogue','reunion-direction'];
  assert.equal(requests.length, 40);
  assert.equal(report.trials.length, 40);
  assert.equal(report.trials[1].dynamic.order, 22);
  assert.equal(report.trials[0].validFormat, false);
  assert.equal(report.trials[0].parsedIdentified, false);
  for (const [i, row] of report.trials.entries()) {
    assert.equal(row.input, inputs[i%10]);
    assert.equal(row.repetition, i%20 < 10 ? 1 : 2);
    assert.equal(row.thoughtPolicy, 'P2');
    assert.equal(row.effectiveSampler, null);
    assert.equal(row.reevaluation.version, 'A-2-5.1');
    assert.equal(row.speakerAnalysis.version, 'speaker-2');
    assert.equal(row.dynamic.repeated, null);
    const wire = requests[row.dynamic.order - 1];
    assert.deepEqual(wire, requests[report.trials[i%10].dynamic.order - 1]);
    assert.ok(wire.at(-1).content.includes(row.body));
    assert.ok(wire.every(m => !m.content.includes('試行固有')));
  }
  const matches = [...pairs(report)];
  assert.equal(matches.length, 20);
  for (const [a,b] of matches) {
    assert.equal(a.input,b.input);
    assert.equal(a.repetition,b.repetition);
    assert.notEqual(a.mode,b.mode);
  }
  await assert.rejects(fresh.runs.rate({a:{batch:0,step:0},b:{batch:1,step:10},choices:Array(6).fill('tie')}));
  await fresh.runs.rate({a:{batch:0,step:0},b:{batch:1,step:0},choices:Array(6).fill('tie')});
  await fresh.runs.review(s1,0,{...report.trials[0].reevaluation.flags,unnatural:1},true);
  const saved = (await open()).runs.report();
  assert.equal([...pairs(saved)].length,19);
  assert.deepEqual(saved.trials[0].original,report.trials[0].original);
  assert.deepEqual(saved.trials[0].reevaluation,report.trials[0].reevaluation);
  assert.equal(saved.summaries[0].repeated.count,1);
  assert.equal(saved.summaries[0].repeated.n,1);
  assert.equal(saved.summaries[0].directionCompliance.n,6);
  const json = JSON.parse(comparisonFile(saved,'json').content);
  assert.deepEqual(json.trials,saved.trials);
  const md = comparisonFile(saved,'md').content;
  assert.match(md,/反復（人手）あり/);
  for (const row of saved.trials) {
    assert.ok(md.includes(row.raw));
    assert.ok(md.includes(row.stop.kept));
  }
});

test('A-3-1 rejects drift in the recorded range, shared settings, fixed input, repetition or order', async t => {
  const { open, requests, store } = setup(t, async () => reply('凪「はい」'));
  const { runs, runner } = await open();
  await assert.rejects(runs.prepare('S1','','',samplerHost('B')));
  await assert.rejects(runs.prepare('S1','','',samplerHost('C')));
  await assert.rejects(runs.prepare('S0','','',{...samplerHost('B'), temperature:0.9}));
  const id = await runs.prepare('S0','','');
  await runner.play(id, true, () => runner.pause());
  const head = await store.read();
  for (const change of [
    b => { b.steps[0].inputId='harbor-thought'; },
    b => { b.steps[0].repetition=2; },
    b => { b.results[0].dynamic.order=2; },
    b => { b.settings.promptVersion='A-2-4.2'; },
    b => { b.settings.context=4096; },
  ]) {
    const data = JSON.parse(head.payload);
    change(data.batches[0]);
    store.read = async () => ({...head, payload: JSON.stringify(data)});
    await assert.rejects(open());
  }
  assert.equal(requests.length,1);
});

test('A-3-2 generates a fresh baseline and matches only T0 and T1 for the same public input and repetition', async t => {
  const { open, requests } = setup(t, async n => reply('凪「新規応答' + n + '」'));
  const { runs, runner } = await open();
  const s1 = await runs.prepare('S1', '', '');
  await runner.play(s1, true);
  await runs.review(s1, 0, { ...runs.report().trials[0].reevaluation.flags, unnatural: 1 }, true);
  const old = runs.report();
  const t0 = await runs.prepare('T0', '', '');
  assert.equal(runs.trials()[1].results.length, 0);
  await assert.rejects(runner.play(t0, false));
  assert.equal(requests.length, 20);
  await runner.play(t0, true, () => runner.pause());
  const fresh = await open();
  const t1 = await fresh.runs.prepare('T1', '', '');
  await fresh.runner.play(t1, true);
  await fresh.runner.play(t0, true);
  await assert.rejects(fresh.runs.prepare('T0', '', ''), /各条件1回/);
  assert.equal(requests.length, 60);
  const data = (await open()).runs;
  const report = data.report();
  const [reference, baseline, testCase] = report.conditions;
  assert.deepEqual(baseline.host, reference.host);
  assert.equal(baseline.host.dynamicRange, 0);
  assert.equal(baseline.host.temperature, 0.82);
  assert.deepEqual(testCase.host, { ...baseline.host, temperature: 0.65 });
  assert.deepEqual(baseline.settings, { ...reference.settings, protocol: 'A-3-2.1/P2' });
  assert.deepEqual(baseline.settings, testCase.settings);
  assert.deepEqual(report.trials.slice(0,20), old.trials);
  const rows = report.trials.slice(20);
  assert.equal(rows.length, 40);
  assert.equal(rows[1].dynamic.order, 22);
  assert.equal(new Set(rows.map(r => r.dynamic.order)).size, 40);
  for (const [i, row] of rows.entries()) {
    const prior = old.trials[i%20];
    assert.equal(row.input, prior.input);
    assert.equal(row.repetition, prior.repetition);
    assert.equal(row.mode, i < 20 ? 'T0' : 'T1');
    assert.equal(row.raw, '凪「新規応答' + (20 + row.dynamic.order) + '」');
    assert.equal(row.human, null);
    assert.equal(row.dynamic.repeated, null);
    assert.equal(row.thoughtPolicy, 'P2');
    assert.equal(row.reevaluation.version, 'A-2-5.1');
    assert.equal(row.speakerAnalysis.version, 'speaker-2');
    assert.equal(row.effectiveSampler, null);
    assert.deepEqual(requests[19 + row.dynamic.order], requests[i%20]);
  }
  const matches = [...pairs(report)];
  assert.equal(matches.length, 20);
  for (const [a,b] of matches) {
    assert.deepEqual([a.mode,b.mode], ['T0','T1']);
    assert.equal(a.input,b.input);
    assert.equal(a.repetition,b.repetition);
  }
  const rating = {a:{batch:1,step:0},b:{batch:2,step:0},choices:Array(6).fill('tie')};
  await assert.rejects(data.rate({...rating,a:{batch:0,step:0}}));
  await assert.rejects(data.rate({...rating,b:{batch:2,step:10}}));
  await data.rate(rating);
  await data.review(t0,0,{...rows[0].reevaluation.flags,unnatural:2},false);
  const saved = (await open()).runs.report();
  assert.deepEqual(saved.ratings,[rating]);
  assert.deepEqual(saved.trials.slice(0,20),old.trials);
  assert.equal(saved.trials[20].dynamic.repeated,false);
  assert.deepEqual(saved.trials[20].original,rows[0].original);
  const file = JSON.parse(comparisonFile(saved,'json').content);
  assert.deepEqual(file.trials, saved.trials);
  assert.deepEqual(file.summaries.filter(s => s.by === 'all').map(s => s.planned), [20,20,20]);
  const md = comparisonFile(saved,'md').content;
  const section = md.split('## Temperature比較 A-3-2')[1].split('## 動的温度幅比較 A-3-1')[0];
  for (const r of rows) assert.ok(section.includes(r.raw));
  for (const r of old.trials) assert.ok(!section.includes(r.raw));
});

test('A-3-2 refuses any recorded change outside the assigned temperature before dispatch', async t => {
  const { open, requests } = setup(t);
  const { runs } = await open();
  const baseline = { ...samplerHost('B'), dynamicRange: 0 };
  for (const change of [{temperature: 0.82}, {dynamicRange: 0.5}, {topK: 41}, {seed: 42}, {dryMultiplier: 0.8}]) {
    await assert.rejects(runs.prepare('T1','','',{...baseline,temperature:0.65,...change}));
  }
  await assert.rejects(runs.prepare('T0','','',{...baseline,temperature:0.65}));
  assert.equal(requests.length,0);
  assert.deepEqual(runs.trials(),[]);
});

const modelCheck = file => ({ file, thinking: 'off', source: null, revision: null, sha256: null, template: null });
const originalModel = 'Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-Q4_K_M.gguf';
const communityModel = 'Qwen3.5-9B-Q4_K_M.gguf';

test('A-4-1 separates manual model verification, incidents and new matched requests from T0', async t => {
  const { open, requests } = setup(t, async n => ({ ...reply('凪「今回の応答' + n + '」'), reasoningDelta: n === 21 }));
  const { runs, runner } = await open();
  const baseline = await runs.prepare('T0', '', '');
  await runner.play(baseline,true);
  const old = runs.report();
  const m0 = await runs.prepare('M0','','');
  const check0 = { ...modelCheck(originalModel), source:'example/repo', sha256:'a'.repeat(64), template:'test-1',revision:'abcdef0' };
  const check1 = modelCheck(communityModel);
  await runs.recordModel(m0,'load');
  await assert.rejects(runner.play(m0,true));
  await assert.rejects(runner.play(m0,true,undefined,check1));
  await assert.rejects(runner.play(m0,true,undefined,{...check0,sha256:'not-a-hash'}));
  await assert.rejects(runner.play(m0,true,undefined,{...check0,template:'/private/path'}));
  assert.equal(requests.length,20);
  const empty = runs.report();
  assert.equal(empty.trials[20].outcome,'unexecuted');
  assert.equal(empty.conditions[1].modelStudy.log[0].kind,'load');
  assert.match(comparisonFile(empty,'md').content,/モデル読込失敗/);
  await runner.play(m0,true,()=>runner.pause(),check0);
  await runs.recordModel(m0,'heat');
  const fresh = await open();
  const m1 = await fresh.runs.prepare('M1','','');
  await fresh.runner.play(m1,true,undefined,check1);
  await assert.rejects(fresh.runner.play(m0,true,undefined,check1));
  await fresh.runner.play(m0,true,undefined,check0);
  await assert.rejects(fresh.runs.prepare('M0','',''),/各条件1回/);
  assert.equal(requests.length,60);
  const loaded = (await open()).runs;
  const report = loaded.report();
  assert.deepEqual(report.trials.slice(0,20),old.trials);
  const [ref,a,b] = report.conditions;
  assert.deepEqual(a.settings,{...ref.settings,protocol:'A-4-1.1/P2'});
  assert.deepEqual(a.settings,b.settings);
  assert.deepEqual(a.host,ref.host);
  assert.deepEqual(b.host,{...a.host,model:communityModel});
  assert.equal(b.modelStudy.effectiveThinking,null);
  assert.equal(b.modelStudy.effectiveTemplate,null);
  assert.equal(b.modelStudy.source,'https://huggingface.co/lmstudio-community/Qwen3.5-9B-GGUF');
  assert.deepEqual(a.modelStudy.log.map(e => [e.kind,e.after]),[['load',0],['confirmed',0],['heat',1],['confirmed',1]]);
  assert.deepEqual(a.modelStudy.log[1].check,check0);
  const compared = report.trials.slice(20);
  assert.equal(compared[1].dynamic.order,22);
  for (const [i,r] of compared.entries()) {
    assert.deepEqual(requests[19+r.dynamic.order],requests[i%20]);
    assert.equal(r.dynamic.observation.reasoningDelta,i===0);
    assert.equal(r.input,old.trials[i%20].input);
    assert.equal(r.repetition,old.trials[i%20].repetition);
    assert.equal(r.thoughtPolicy,'P2');
    assert.equal(r.reevaluation.version,'A-2-5.1');
    assert.equal(r.speakerAnalysis.version,'speaker-2');
    assert.equal(r.stop.version,'A-2-3.1');
    assert.equal(r.effectiveSampler,null);
  }
  const matched = [...pairs(report)];
  assert.equal(matched.length,20);
  assert.ok(matched.every(([x,y]) => x.mode==='M0' && y.mode==='M1' && x.input===y.input && x.repetition===y.repetition));
  await loaded.rate({a:{batch:1,step:0},b:{batch:2,step:0},choices:Array(6).fill('tie')});
  const review = { comfortable:true,consistent:false,history:true,visibleThinking:false };
  await loaded.review(m0,6,{...compared[6].reevaluation.flags,unnatural:1},false,review);
  const saved = (await open()).runs.report();
  assert.equal([...pairs(saved)].length,19);
  assert.deepEqual(saved.trials[26].dynamic.observation.review,review);
  assert.deepEqual(saved.trials[26].original,compared[6].original);
  const json = JSON.parse(comparisonFile(saved,'json').content);
  assert.deepEqual(json.conditions,saved.conditions);
  assert.deepEqual(json.trials,saved.trials);
  const markdown = comparisonFile(saved,'md').content;
  assert.match(markdown,/著しい発熱/);
  assert.match(markdown,/SDK reasoning 出力 受信あり/);
  assert.match(markdown,/長期履歴の情報を正しく参照（人手）○/);
  const section = markdown.split('## モデル比較 A-4-1')[1].split('## Temperature比較 A-3-2')[0];
  assert.ok(compared.every(r => section.includes(r.raw)));
  assert.ok(old.trials.every(r => !section.includes(r.raw)));
});

test('A-4-1 rejects wrong file and sampler settings, then pauses after an empty reply without automatic retries', async t => {
  const { open, requests } = setup(t,async () => reply(''));
  const { runs, runner } = await open();
  const host = { ...samplerHost('B'), dynamicRange:0 };
  await assert.rejects(runs.prepare('M1','','',host));
  await assert.rejects(runs.prepare('M1','','',{...host,model:communityModel,temperature:0.65}));
  await assert.rejects(runs.prepare('M0','','',{...host,quantization:'Q6_K'}));
  const id = await runs.prepare('M1','','');
  await runner.play(id,true,undefined,modelCheck(communityModel));
  assert.equal(requests.length,1);
  assert.equal(runs.trials()[0].state,'paused');
  await runs.recordModel(id,'memory');
  const report = (await open()).runs.report();
  assert.equal(report.trials[0].dynamic.observation.reasoningDelta,null);
  assert.equal(report.trials[1].outcome,'unexecuted');
  assert.equal(report.conditions[0].modelStudy.log.at(-1).kind,'memory');
});

const quantizedModel = 'Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-Q6_K.gguf';
test('A-4-2 runs 40 new matched trials, preserving M0 and separating orders, pairs and exports', async t => {
  const { open, requests } = setup(t, async n => reply('凪「応答' + n + '」'));
  const { runs, runner } = await open();
  const q4 = { ...modelCheck(originalModel), revision: 'same-revision' };
  const q6 = { ...modelCheck(quantizedModel), revision: 'same-revision' };
  const prior = await runs.prepare('M0','','');
  await runner.play(prior,true,undefined,q4);
  const reference = runs.report();
  const first = await runs.prepare('Q0','','');
  await runner.play(first,true,() => runner.pause(),q4);
  await runs.recordModel(first,'heat');
  const second = await runs.prepare('Q1','','');
  await runs.recordModel(second,'load');
  await assert.rejects(runner.play(second,true,undefined,q4));
  await assert.rejects(runner.play(second,true,undefined,modelCheck(communityModel)));
  assert.equal(requests.length,21);
  const resumed = await open();
  await resumed.runner.play(second,true,undefined,q6);
  await resumed.runner.play(first,true,undefined,q4);
  const stored = (await open()).runs;
  const report = stored.report();
  assert.equal(requests.length,60);
  assert.deepEqual(report.trials.slice(0,20),reference.trials);
  assert.deepEqual(report.conditions[0],reference.conditions[0]);
  const [m0,q0,q1] = report.conditions;
  assert.deepEqual(q0.host,m0.host);
  assert.deepEqual(q1.host,{...q0.host,model:quantizedModel,quantization:'Q6_K'});
  assert.deepEqual(q0.settings,{...m0.settings,protocol:'A-4-2.1/P2'});
  assert.deepEqual(q0.settings,q1.settings);
  assert.equal(q0.modelStudy.source,'https://huggingface.co/HauhauCS/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive');
  assert.equal(q1.modelStudy.source,q0.modelStudy.source);
  assert.deepEqual(q0.modelStudy.log.map(e=>[e.kind,e.after]),[['confirmed',0],['heat',1],['confirmed',1]]);
  assert.equal(q1.modelStudy.log[1].check.revision,q4.revision);
  assert.equal(q1.modelStudy.log[0].kind,'load');
  assert.equal(report.trials[21].dynamic.order,22);
  for (const [i,r] of report.trials.slice(20).entries()) {
    assert.deepEqual(requests[19+r.dynamic.order],requests[i%20]);
    assert.equal(r.thoughtPolicy,'P2');
    assert.equal(r.reevaluation.version,'A-2-5.1');
    assert.equal(r.stop.version,'A-2-3.1');
    assert.equal(r.speakerAnalysis.version,'speaker-2');
    assert.equal(r.effectiveSampler,null);
  }
  const comparisons = [...pairs(report)];
  assert.equal(comparisons.length,20);
  assert.ok(comparisons.every(([a,b])=>a.mode==='Q0' && b.mode==='Q1' && a.input===b.input && a.repetition===b.repetition));
  const json = JSON.parse(comparisonFile(report,'json').content);
  assert.deepEqual(json.conditions,report.conditions);
  assert.deepEqual(json.trials,report.trials);
  const md = comparisonFile(report,'md').content;
  const section = md.split('## 量子化比較 A-4-2')[1].split('## モデル比較 A-4-1')[0];
  assert.ok(report.trials.slice(20).every(r=>section.includes(r.raw)));
  assert.ok(reference.trials.every(r=>!section.includes(r.raw)));
  await assert.rejects(stored.prepare('Q0','',''),/各条件1回/);
});

test('A-4-2 rejects mismatched quantization or sampler, saves incidents without sending and pauses on failure', async t => {
  const { open, requests } = setup(t,async () => reply(''));
  const { runs, runner } = await open();
  const host = { ...samplerHost('B'), dynamicRange:0, model:quantizedModel, quantization:'Q6_K' };
  await assert.rejects(runs.prepare('Q0','','',host));
  await assert.rejects(runs.prepare('Q1','','',{...host,quantization:'Q4_K_M'}));
  await assert.rejects(runs.prepare('Q1','','',{...host,temperature:0.65}));
  const id = await runs.prepare('Q1','','');
  await runs.recordModel(id,'memory');
  assert.match(comparisonFile((await open()).runs.report(),'md').content,/メモリ不足/);
  assert.equal(requests.length,0);
  await runner.play(id,true,undefined,modelCheck(quantizedModel));
  assert.equal(requests.length,1);
  assert.equal(runs.trials()[0].state,'paused');
  assert.equal(runs.report().trials[1].outcome,'unexecuted');
});

const finalCheck = modelCheck(quantizedModel);
test('A-5-1 reuses suite A wire, switches only application settings and saves 20 blind pairs without new calls', async t => {
  const { open, requests } = setup(t,async n => reply(n <= 50 ? 'C1: おはよう。' : '凪「どちらですか？」\n海斗「ここです。」'));
  const {runs,runner} = await open();
  await runner.play(await runs.prepare('suiteA','',''),true);
  const old = runs.report();
  const g0 = await runs.prepare('G0','','');
  await assert.rejects(runner.play(g0,true,undefined,modelCheck(originalModel)));
  await runner.play(g0,true,undefined,finalCheck);
  const g1 = await runs.prepare('G1','','');
  await runner.play(g1,true,undefined,finalCheck);
  const report = runs.report();
  const [a,b,c] = report.conditions;
  assert.deepEqual(b.host,c.host);
  assert.equal(b.host.quantization,'Q6_K');
  assert.equal(b.host.dynamicRange,0);
  assert.equal(b.host.temperature,0.82);
  assert.deepEqual(b.settings,{...a.settings,protocol:'A-5-1.1/general'});
  assert.deepEqual(c.settings,{...b.settings,format:'natural',promptVersion:'A-2-4.1',inputVersion:'A-2-2.1',stopVersion:'A-2-3.1'});
  assert.deepEqual(requests.slice(25,50),requests.slice(0,25));
  assert.deepEqual(report.trials.slice(0,25),old.trials);
  for(const [i,r] of report.trials.slice(25).entries()){
    const legacy=i<25;
    assert.equal(r.input,old.trials[i%25].input);
    assert.equal(r.dynamic.order,i+1);
    assert.equal(r.thoughtPolicy,legacy?'P1':'P2');
    assert.equal(r.stop.version,legacy?'R11':'A-2-3.1');
    assert.equal(r.reevaluation.version,'A-2-5.1');
    assert.equal(r.dynamic.final.audit.currentMatches,true);
    assert.deepEqual(r.dynamic.final.audit.bodyRoles,legacy && r.inputMode==='thought'?['user']:[]);
    if(!legacy) assert.equal(r.speakerAnalysis.version,'speaker-2');
  }
  assert.equal(report.trials[50].dynamic.final.followingLines,1);
  const blind=[...pairs(report)];
  assert.equal(blind.length,25);
  for(const [a,b] of blind.slice(0,20)){
    assert.equal(a.mode,'G0'); assert.equal(b.mode,'G1');
    assert.equal(a.input,b.input);
    await runs.rate({a:{batch:a.batch,step:a.step},b:{batch:b.batch,step:b.step},choices:Array(8).fill('tie')});
  }
  await runs.review(g1,0,{...report.trials[50].reevaluation.flags,keptControl:true,unnatural:1},false,undefined,3);
  const saved=(await open()).runs.report();
  assert.equal([...pairs(saved)].length,5);
  const data=JSON.parse(comparisonFile(saved,'json').content);
  assert.deepEqual(data.finalIndicators.map(x=>x.blindRated),[20,20]);
  assert.equal(data.finalIndicators[1].overTwoHuman.count,1);
  assert.equal(data.finalIndicators[1].keptViolationsHuman.count,1);
  assert.equal(data.finalIndicators[1].unnaturalPer1000,1000/saved.trials[50].keptChars);
  assert.deepEqual(saved.trials[50].original,report.trials[50].original);
  assert.equal(requests.length,75);
  await assert.rejects(runs.prepare('G0','',''),/各条件1回/);
});

test('A-5-1 C20 keeps ordered candidates and public history through reload and excludes all private inputs', async t => {
  const {open,requests} = setup(t,async n=>reply('凪「応答' + n + 'です。」'));
  const {runs,runner}=await open();
  const id=await runs.prepare('C20','','');
  await runner.play(id,true,()=>{if(requests.length===11)runner.pause();},finalCheck);
  assert.equal(requests.length,11);
  const next=await open();
  await next.runner.play(id,true,undefined,finalCheck);
  assert.equal(requests.length,20);
  const fresh=(await open()).runs;
  const report=fresh.report();
  assert.equal(report.conditions.length,1);
  assert.equal(report.trials.length,20);
  assert.equal([...pairs(report)].length,0);
  const turns=report.trials;
  const thoughts=turns.filter(r=>r.inputMode==='thought');
  assert.equal(thoughts.length,3);
  for(const [i,row] of turns.entries()){
    const history=requests[i].slice(0,-1);
    const audit=row.dynamic.final.audit;
    assert.equal(row.dynamic.order,i+1);
    assert.equal(audit.matchedReplies,i);
    assert.equal(audit.currentMatches,true);
    assert.equal(audit.matchedPublic,audit.expectedPublic);
    assert.deepEqual(audit.bodyRoles,[]);
    assert.deepEqual(audit.markerRoles,[]);
    for(const t of thoughts) assert.ok(!JSON.stringify(requests[i]).includes(t.body));
    assert.deepEqual(history.filter(m=>m.role==='assistant').map(m=>m.content),turns.slice(0,i).map(r=>r.stop.kept));
    for(const prior of turns.slice(0,i)) assert.equal(history.some(m=>m.content.includes(prior.body)),
      !['thought','direction'].includes(prior.inputMode));
    if(row.inputMode==='thought') assert.match(requests[i].at(-1).content,/現在の場面から自然に/);
  }
  const original=turns[17].reevaluation;
  await fresh.review(id,17,{...original.flags,unnatural:0},null,{comfortable:true,history:false,consistent:true,visibleThinking:false});
  const rated=(await open()).runs.report();
  assert.deepEqual(rated.trials[17].reevaluation,original);
  assert.deepEqual(JSON.parse(comparisonFile(rated,'json').content).finalIndicators[0].memoryHuman,{count:0,n:1});
  assert.match(comparisonFile(rated,'md').content,/過去の候補一致 19\/19/);
  assert.equal(rated.conditions[0].modelStudy.log[1].after,11);
});

test('A-5-1 extended plans are optional, use five passes, and do not pair with the first study',async t=>{
  const {open,requests}=setup(t);
  const {runs,runner}=await open();
  for (const mode of ['G0D','G1D','G1']) {
    const id=await runs.prepare(mode,'','');
    await runner.play(id,true,()=>runner.pause(),finalCheck);
  }
  for(const plan of runs.trials().slice(0,2)) {
    assert.equal(plan.steps.length,125);
    assert.ok(plan.steps.every((s,i)=>s.inputId===plan.steps[i%25].inputId && s.repetition===1+Math.floor(i/25)));
  }
  const report=runs.report();
  assert.deepEqual([...pairs(report)].map(([x,y])=>[x.mode,y.mode]),[['G0D','G1D']]);
  assert.equal(report.trials[250].dynamic.order,1);
  assert.equal(requests.length,3);
});

test('A-5-1 unknown native end blocks both series and normal inference until explicit restart',async t=>{
  const {open,requests}=setup(t,async()=>({terminal:'unknown',content:''}));
  const {runs,runner}=await open();
  const id=await runs.prepare('C20','','');
  await runner.play(id,true,undefined,finalCheck);
  assert.equal(requests.length,1);
  assert.ok(runs.blocked);
  const fresh=await open();
  assert.ok(fresh.runs.blocked);
  await assert.rejects(fresh.runner.play(id,true,undefined,finalCheck));
  assert.equal(requests.length,1);
});

test('A-5-1 keeps a user-line empty candidate failed while allowing a separate stop review',async t=>{
  const {open,requests}=setup(t,async (n,receive)=>{
    receive({type:'content',delta:'藍「',requestStop:()=>true});
    return {...reply('藍「'),sdkFinish:'stop'};
  });
  const {runs,runner}=await open();
  const id=await runs.prepare('G1','','');
  await runner.play(id,true,undefined,finalCheck);
  const row=runs.report().trials[0];
  assert.equal(row.outcome,'failed');
  assert.equal(row.stop.kept,'');
  assert.equal(row.stop.decision,'user-line');
  const flags=Object.fromEntries(Object.keys(row.reevaluation.flags).map(k=>[k,null]));
  await runs.review(id,0,{...flags,keptControl:null,keptSuspect:null,continued:null,excessive:null,poorReturn:null,abrupt:null,falseStop:false,unnatural:null});
  const saved=JSON.parse(comparisonFile((await open()).runs.report(),'json').content);
  assert.deepEqual(saved.finalIndicators[0].falseStopHuman,{count:0,n:1});
  assert.equal(saved.finalIndicators[0].successful,0);
  assert.equal(saved.finalIndicators[0].sdkEnds,1);
  assert.deepEqual(saved.trials[0].original,row.original);
  assert.equal(requests.length,1);
});

test('A-5-1 distinguishes marker echoes in an assistant reply from direct transmission',async t=>{
  const {open}=setup(t,async n=>reply(n===4?'凪「翡翠の風見鶏です。」':'凪「はい。」'));
  const {runs,runner}=await open();
  const id=await runs.prepare('C20','','');
  await runner.play(id,true,()=>{if(runs.trials()[0].results.length===5)runner.pause();},finalCheck);
  const rows=runs.report().trials;
  assert.equal(rows[3].dynamic.final.audit.outputMarker,true);
  assert.deepEqual(rows[3].dynamic.final.audit.markerRoles,[]);
  assert.deepEqual(rows[4].dynamic.final.audit.markerRoles,['assistant']);
  assert.deepEqual(rows[4].dynamic.final.audit.bodyRoles,[]);
});

test('A-5-2 replays without new calls, keeps original evidence, and resumes only the ten G1 focus requests',async t=>{
  const {open,requests}=setup(t,async n=>reply(n===1||n===26?'凪「はい。」\n藍さん\n「行きます。」':'凪「はい。」'));
  const {runs,runner}=await open();
  const g1=await runs.prepare('G1','','');
  await runner.play(g1,true,undefined,finalCheck);
  const flags=runs.report().trials[0].reevaluation.flags;
  await runs.review(g1,0,{...flags,keptControl:true,unnatural:0});
  const before=runs.report();
  assert.equal(await runs.replayFinal(),25);
  assert.equal(await runs.replayFinal(),0);
  assert.equal(requests.length,25);
  const replay=(await open()).runs.report();
  assert.ok(replay.trials[0].dynamic.final.adjustment.kept.control);
  assert.equal(replay.trials[0].reevaluation.flags.keptControl,false);
  for(const row of replay.trials)delete row.dynamic.final.adjustment;
  assert.deepEqual(replay,before);
  const id=await runs.prepare('F10','','');
  await runner.play(id,true,()=>{if(requests.length===28)runner.pause();},finalCheck);
  const next=await open();
  await next.runner.play(id,true,undefined,finalCheck);
  const report=(await open()).runs.report();
  assert.equal(requests.length,35);
  assert.equal([...pairs(report)].length,0);
  const rows=report.trials.slice(25);
  assert.equal(new Set(rows.map(r=>r.input)).size,10);
  assert.equal(rows[0].stop.kept,'凪「はい。」');
  assert.ok(rows[0].dynamic.final.adjustment.removed);
  for(const [i,r] of rows.entries()){
    assert.deepEqual(requests[25+i],requests[before.trials.findIndex(x=>x.input===r.input)]);
    assert.equal(r.dynamic.order,i+1);
    assert.equal(r.stop.version,'A-5-2.1');
    assert.equal(r.reevaluation.version,'A-5-2.1');
    assert.equal(r.thoughtPolicy,'P2');
    assert.equal(r.speakerAnalysis.version,'speaker-2');
  }
  assert.deepEqual(report.conditions[0].host,report.conditions[1].host);
  const exported=JSON.parse(comparisonFile(report,'json').content);
  assert.deepEqual(exported.adjustments.map(a=>a.assessed),[25,10]);
  assert.equal(exported.adjustments[1].removed,1);
  assert.equal(exported.adjustments[0].kept,1);
  assert.match(comparisonFile(report,'md').content,/重点試験 A-5-2/);
});
