import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, pairs } from '../src/application/comparison-report.ts';
import { comparisonFile, tables } from '../src/application/comparison-export.ts';
import { criteria, emptyHost, hostRule, measure } from '../src/application/comparison-record.ts';
import { makeBatch } from '../src/application/comparison-plan.ts';
import { comparisonRoom } from '../src/application/comparison-room.ts';
import { comparisonScenarios } from '../src/diagnostics/comparison-scenarios.ts';

function fixture() {
  const rooms = comparisonScenarios().map(comparisonRoom);
  const batch = makeBatch('standard', rooms, '', { ...emptyHost(), model: 'M-8B', temperature: 0 });
  const result = (outcome, raw, total, flags = []) => ({
    outcome, raw, issues: flags, generationId: null, saves: [1.2, 2.3],
    metrics: total === null ? null : measure({
      outcome, generation: { raw, request: [] },
      timing: { sentAt: 0, firstEventAt: 0, firstTextAt: 100, endedAt: total },
      exactTokens: { input: 30, output: 2 }, comparison: { identified: true }, sdkFinish: 'stop',
    }),
  });
  batch.results.push(result('completed', '桜🌸', 1100), result('completed', '雨', 2100, ['control', 'suspect']),
    result('completed', '風', null, ['format']), result('failed', '失敗', 5200), result('stopped', '途中', 600),
    result('interrupted', '', null), result('timeout', '', null), result('budget', '', null));
  batch.state = 'ended';
  return { rooms, batch };
}

test('rates have explicit denominators, failed and stopped results keep raw values without skewing success latency', () => {
  const { rooms, batch } = fixture();
  const { trials, summaries } = buildReport([batch], rooms, []);
  assert.equal(summaries.length, 11);
  const all = summaries[0];
  assert.equal(all.planned, 25);
  assert.equal(all.unexecuted, 17);
  assert.equal(all.errors, 3);
  assert.equal(all.interrupted, 2);
  assert.deepEqual(all.success, { count: 3, n: 8, percent: 37.5 });
  assert.equal(all.validFormat.count, 2);
  assert.equal(all.validFormat.n, 3);
  assert.equal(all.violation.percent, 100 / 3);
  assert.equal(all.suspected.percent, 100 / 3);
  assert.deepEqual(all.identified, { count: 2, n: 2, percent: 100 });
  assert.deepEqual(all.totalMs, { n: 2, mean: 1600, median: 1600 });
  assert.deepEqual(all.ttftMs, { n: 2, mean: 100, median: 100 });
  assert.equal(all.charsPerSecond.mean, 1.25);
  assert.equal(all.tokensPerSecond.mean, 1.5);
  assert.equal(all.outputChars.mean, 4 / 3);
  assert.deepEqual(all.saveMs, { n: 8, mean: 3.5, median: 3.5 });
  assert.equal(trials[0].firstEventMs, 0);
  assert.equal(trials[3].raw, '失敗');
  assert.equal(trials[3].totalMs, 5200);
  assert.equal(trials[4].violation, null);
  assert.equal(trials[7].outputChars, null);
  assert.equal(trials[8].raw, null);
  const empty = summaries.find(s => s.value === 'archive');
  assert.equal(empty.success.percent, null);
  assert.deepEqual(empty.ttftMs, { n: 0, mean: null, median: null });
  assert.equal(summaries.find(s => s.value === 'harbor').success.n, 5);
  assert.equal(summaries.find(s => s.value === 'dialogue').planned, 5);
});

test('grouping uses all registered conditions, versions and the input, independent of row order', () => {
  const { rooms, batch } = fixture();
  const clone = () => structuredClone(batch);
  const changed = [clone(), clone(), clone(), clone(), clone()];
  changed[0].host.temperature = 0.01;
  changed[1].host.quantization = 'Q4_K_M';
  changed[2].settings.commit = 'a'.repeat(40);
  changed[3].host.hostContext = 8192;
  const report = buildReport([batch, ...changed], rooms, []);
  assert.equal(report.conditions.length, 5);
  assert.equal(report.summaries[0].planned, 50);
  assert.equal(tables(report)[0].rows[0].length, 6);
  const matches = [...pairs(report)];
  assert.ok(matches.length);
  for (const [a, b] of matches) {
    assert.equal(a.input, b.input);
    assert.equal(a.scenario, b.scenario);
    assert.notEqual(a.condition, b.condition);
    assert.equal(a.outcome, 'completed');
    assert.equal(b.outcome, 'completed');
  }
  const same = buildReport([batch, clone()], rooms, []);
  assert.equal([...pairs(same)].length, 0);
  const partial = clone();
  partial.host.temperature = null;
  assert.equal([...pairs(buildReport([batch, partial], rooms, []))].length, 0);
  assert.equal(criteria.length, 6);
});

test('UTF-8 exports project only fixtures and test results, preserve Japanese and safely quote generated Markdown', () => {
  const { rooms, batch } = fixture();
  rooms[0].data.rooms[0].name = 'PRIVATE_NAME';
  rooms[0].data.messages.push({ display: 'PRIVATE_CHAT', sent: 'PRIVATE_PROMPT' });
  batch.results[1].raw = '問題例\n```\n# 見出し\n"引用",🌊';
  const report = buildReport([batch], rooms, []);
  const read = format => {
    const file = comparisonFile(report, format);
    assert.ok(file.name.endsWith('.' + format));
    const data = Buffer.from(file.content, 'utf8').toString('utf8');
    assert.doesNotMatch(data, /PRIVATE_|�|roomId|branchId|actorId|generationId/);
    assert.ok(!data.includes(batch.id));
    assert.match(data, /未取得/);
    return data;
  };
  const json = JSON.parse(read('json'));
  assert.equal(json.trials.length, 25);
  assert.equal(json.trials[1].raw, batch.results[1].raw);
  assert.equal(json.trials[0].body, rooms[0].inputs[0].body);
  assert.equal(json.conditions[0].host.temperature, 0);
  const md = read('md');
  assert.match(md, /試験条件[\s\S]*集計[\s\S]*代表例[\s\S]*桜🌸[\s\S]*問題例[\s\S]*````\n問題例[\s\S]*未取得項目/);
  const csv = read('csv');
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.doesNotMatch(csv, /桜🌸|問題例/);
  const records = csv.slice(1).trim().split('\r\n').map(line => line.slice(1,-1).split('","'));
  assert.equal(records.length, 12);
  assert.ok(records.every(row => row.length === records[0].length));
  assert.equal(records[1][records[0].indexOf('成功%')], '37.5');
  assert.equal(records[1][records[0].indexOf('成功母数')], '8');
  rooms[0].inputs[0].body = 'PRIVATE_INPUT';
  assert.throws(() => buildReport([batch], rooms, []), /内蔵データ/);
});

test('registration rejects extra personal fields, file paths, email, formulas, nonfinite and invalid values', () => {
  for (const invalid of [{ name: 'private' }, { device: '123456789012345' }, { device: 'test@example.com' }, { model: '/private/model' },
    { quantization: '=SUM(A1)' }, { temperature: Infinity }, { hostContext: -1 }, { layla: 'account' }]) {
    assert.equal(hostRule({ ...emptyHost(), ...invalid }), false);
  }
});
