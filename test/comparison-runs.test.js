import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SQLiteComparisons } from '../src/adapters/sqlite-comparisons.ts';
import { SQLiteStorage } from '../src/adapters/sqlite-storage.ts';
import { ComparisonRuns } from '../src/application/comparison-runs.ts';
import { DiagnosticSession } from '../src/application/diagnostic-session.ts';
import { createMetrics } from '../src/application/diagnostic-metrics.ts';
import { Saves } from '../src/application/saves.ts';
import { Generate } from '../src/application/generate.ts';
import { Chat } from '../src/application/chat.ts';
import { ChatGeneration } from '../src/application/chat-generation.ts';
import { Rooms } from '../src/application/rooms.ts';
import { StorageConflict } from '../src/application/ports/storage.ts';
import { exportBackup } from '../src/core/domain/backup.ts';
import { comparisonScenarios } from '../src/diagnostics/comparison-scenarios.ts';
import { now, story } from './domain-fixture.js';

function database(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = async (query, params = []) => {
    const statement = db.prepare(query);
    if (/^SELECT|^PRAGMA user_version$/.test(query)) return statement.all(...params);
    statement.run(...params);
    return [];
  };
  return sql;
}

const bridge = stream => ({ connection: () => 'layla-bridge', stream });
function setup(sql, store = new SQLiteComparisons(sql)) {
  const normal = new Saves(new SQLiteStorage(sql));
  const runs = new ComparisonRuns(store, normal);
  const { log, report } = createMetrics();
  const generator = new Generate(bridge(() => assert.fail('unexpected inference')), normal, { report });
  const session = new DiagnosticSession(normal, generator, log, undefined, runs);
  return { normal, runs, session, generator };
}

function normalRequest() {
  return { id: 'normal-request', roomId: 'room', branchId: 'root', localConfirmed: true, timeoutMs: 10000,
    prompt: { fixed: [], confirmed: [], variable: [], input: { role: 'user', content: '通常の入力' } } };
}

async function confirm(runs, id, index = 0) {
  const row = runs.read(id).inputs[index];
  await runs.withRoom(id, (saves, scope) => new Chat(saves).confirm({ ...scope, id: crypto.randomUUID(),
    text: row.body, actorId: row.actorId, mode: row.mode }));
}

test('existing SQLite journal, backup, catalogs, search and metrics remain isolated for all five scenarios', async t => {
  const sql = database(t);
  const legacy = new Saves(new SQLiteStorage(sql));
  await legacy.open();
  legacy.edit(data => Object.assign(data, story()));
  await legacy.flush();
  const before = await exportBackup(legacy.snapshot(), now);
  const journal = await sql('SELECT * FROM tnv2_journal');
  const { session, runs, normal } = setup(sql);
  await session.open();
  const originals = comparisonScenarios();
  for (const fixture of originals) {
    const roomId = await runs.create(fixture.id);
    const run = runs.read(roomId);
    assert.equal(run.scenarioVersion, fixture.version);
    assert.equal(run.data.messages.length, fixture.history.length * 2);
    const snapshot = run.data.rooms[0].snapshot;
    assert.deepEqual(snapshot.cast.map(row => row.profile), fixture.snapshot.cast.map(row => row.profile));
    assert.equal(snapshot.scenario.starting.state, fixture.snapshot.scenario.starting.state);
    assert.ok(!normal.roomRecord(roomId));
    assert.deepEqual(new Chat(normal).search({ roomId: 'room', branchId: 'root' }, '寄贈品', null), []);
    await confirm(runs, roomId);
    await runs.withRoom(roomId, async (saves, scope) => {
      const plan = new ChatGeneration(new Generate(bridge(), saves), saves).prepare(scope);
      assert.equal(plan.parts.confirmed.length, fixture.history.length * 2);
      if (fixture.id === 'archive') {
        assert.equal(plan.parts.confirmed[1].content, 'C1: 青い缶にしまいましょう。');
        assert.equal(plan.budget.reason, null);
      }
    });
  }
  assert.equal(runs.list().length, 5);
  assert.deepEqual(comparisonScenarios(), originals);
  assert.deepEqual(normal.snapshot(), story());
  assert.deepEqual(new Rooms(normal).list().map(row => row.id).sort(), ['other-room', 'room']);
  assert.equal(await exportBackup(normal.snapshot(), now), before);
  assert.deepEqual(session.state().rows, []);
  await runs.reset();
  assert.deepEqual(await sql('SELECT * FROM tnv2_journal'), journal);
  assert.deepEqual((await new SQLiteStorage(sql).load()).data, story());
  assert.deepEqual(await sql('PRAGMA user_version').then(rows => rows[0].user_version), 1);
});

test('repeated runs have independent IDs, history, input positions and deletion across restarts', async t => {
  const sql = database(t);
  const { session, runs, normal } = setup(sql);
  await session.open();
  const first = await runs.create('harbor');
  const second = await runs.create('harbor');
  const a = runs.read(first);
  const b = runs.read(second);
  assert.notEqual(first, second);
  assert.notEqual(a.branchId, b.branchId);
  assert.notEqual(a.inputs[0].actorId, b.inputs[0].actorId);
  assert.equal(a.inputs[4].actorId, null);
  a.data.characters[0].profile.name = '読取コピー';
  normal.edit(data => Object.assign(data, story()));
  await normal.flush();
  assert.equal(runs.read(first).data.characters[0].profile.name, '凪');
  await confirm(runs, first, 2);
  const progress = { inputId: a.inputs[2].id, repetition: 3, state: 'paused' };
  await runs.checkpoint(first, progress);
  await assert.rejects(runs.checkpoint(first, { ...progress, inputId: 'invalid' }));
  assert.deepEqual(runs.read(second), b);
  const reopened = setup(sql);
  await reopened.session.open();
  assert.deepEqual(reopened.runs.read(first), runs.read(first));
  assert.deepEqual(reopened.runs.read(first).progress, progress);
  assert.equal(reopened.runs.read(first).data.messages[0].display[0].text, a.inputs[2].body);
  await reopened.runs.remove(first);
  assert.throws(() => reopened.runs.read(first));
  assert.deepEqual(reopened.runs.read(second), b);
  await reopened.runs.reset();
  const fresh = setup(sql);
  await fresh.session.open();
  assert.deepEqual(fresh.runs.list(), []);
  assert.deepEqual(fresh.normal.snapshot(), story());
  await fresh.runs.create('harbor');
});

test('failed write, lost acknowledgement, retry, double tap and stale writer do not duplicate or resurrect data', async t => {
  const sql = database(t);
  let fault = 'before';
  const store = new SQLiteComparisons(async (query, params) => {
    if (!/^(INSERT|UPDATE)/.test(query)) return sql(query, params);
    if (fault === 'before') throw new Error('before');
    const rows = await sql(query, params);
    if (fault === 'after') throw new Error('after');
    return rows;
  });
  const { runs, session } = setup(sql, store);
  await session.open();
  await assert.rejects(runs.create('festival'), /before/);
  assert.deepEqual(runs.list(), []);
  assert.equal(await store.read(), null);
  await assert.rejects(runs.reset());
  fault = 'after';
  await assert.rejects(runs.retry(), /after/);
  const reopened = setup(sql);
  await reopened.session.open();
  assert.equal(reopened.runs.list().length, 1);
  fault = '';
  await session.retrySave();
  assert.deepEqual(runs.list(), reopened.runs.list());
  const creating = runs.create('archive');
  await assert.rejects(runs.create('archive'), /busy/);
  await creating;
  assert.equal(runs.list().length, 2);
  await runs.reset();
  await assert.rejects(reopened.runs.create('harbor'), StorageConflict);
  const fresh = setup(sql);
  await fresh.session.open();
  assert.deepEqual(fresh.runs.list(), []);
});

test('normal and trial generation exclude each other and block destructive operations until explicit host restart', async t => {
  const sql = database(t);
  const { session, runs, normal, generator } = setup(sql);
  await session.open();
  normal.edit(data => Object.assign(data, story()));
  await normal.flush();
  const id = await runs.create('archive');
  await confirm(runs, id);
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const pending = runs.withRoom(id, async (saves, scope) => {
    const engine = new Generate(bridge(() => { started.resolve(); return finish.promise; }), saves);
    const chat = new ChatGeneration(engine, saves);
    return chat.run(scope, true, chat.offer(scope).targetId);
  });
  await started.promise;
  await assert.rejects(runs.remove(id));
  await assert.rejects(runs.reset());
  await assert.rejects(session.hostRestarted());
  await assert.rejects(generator.start(normalRequest()), /unconfirmed|busy/);
  // Simulate process death immediately after dispatch by reopening the persisted image.
  const crash = setup(sql);
  await crash.session.open();
  assert.ok(crash.session.state().blocked);
  assert.equal(crash.runs.read(id).data.generations[0].state, 'streaming');
  await assert.rejects(crash.runs.reset());
  await assert.rejects(crash.runs.remove(id));
  await assert.rejects(crash.generator.start(normalRequest()), /unconfirmed/);
  finish.resolve({ terminal: 'unknown', content: '途中' });
  await pending;
  await assert.rejects(runs.reset());
  await session.hostRestarted();
  assert.equal(runs.read(id).data.generations[0].nativeEnd, 'host-restarted');
  assert.equal(session.state().blocked, false);

  const active = Promise.withResolvers();
  const end = Promise.withResolvers();
  const ordinary = new Generate(bridge(() => { active.resolve(); return end.promise; }), normal);
  const ordinaryRun = ordinary.start(normalRequest());
  await active.promise;
  await assert.rejects(runs.withRoom(id, async () => assert.fail()));
  await assert.rejects(runs.reset());
  end.resolve({ terminal: 'unknown', content: '' });
  await ordinaryRun;
  await assert.rejects(runs.remove(id));
  await session.hostRestarted();
  await runs.reset();
  assert.equal(normal.snapshot().generations[0].nativeEnd, 'host-restarted');
});

test('failure to acknowledge the final result preserves the candidate and never repeats inference', async t => {
  const sql = database(t);
  let fail = false;
  const store = new SQLiteComparisons(async (query, params) => {
    const rows = await sql(query, params);
    if (fail && query.startsWith('UPDATE')) throw new Error('lost acknowledgement');
    return rows;
  });
  const { runs, session } = setup(sql, store);
  await session.open();
  const id = await runs.create('bindery');
  await confirm(runs, id);
  let calls = 0;
  await assert.rejects(runs.withRoom(id, async (saves, scope) => {
    const engine = new Generate(bridge(async () => {
      calls++;
      fail = true;
      return { terminal: 'confirmed', content: 'C1: 厚い紙がおすすめです。' };
    }), saves);
    const chat = new ChatGeneration(engine, saves);
    await chat.run(scope, true, chat.offer(scope).targetId);
  }), /受信結果/);
  assert.equal(session.state().comparisonRetry, true);
  await assert.rejects(runs.reset());
  await assert.rejects(session.hostRestarted());
  fail = false;
  await session.retrySave();
  assert.equal(session.state().blocked, false);
  const fresh = setup(sql);
  await fresh.session.open();
  const result = fresh.runs.read(id).data.generations;
  assert.equal(result.length, 1);
  assert.equal(result[0].raw, 'C1: 厚い紙がおすすめです。');
  assert.equal(result[0].state, 'completed');
  assert.equal(calls, 1);
});

test('unreadable test storage never silently resets or permits generation, normal backup stays accessible', async t => {
  const sql = database(t);
  const original = setup(sql);
  await original.session.open();
  await original.runs.create('reunion');
  original.normal.edit(data => Object.assign(data, story()));
  await original.normal.flush();
  const head = await new SQLiteComparisons(sql).read();
  await sql('UPDATE tnv2_comparisons SET payload = ?', ['{"version":1,"runs":[{}]}']);
  const fresh = setup(sql);
  await assert.rejects(fresh.session.open());
  assert.equal(fresh.session.state().comparisonReload, true);
  assert.deepEqual(fresh.normal.snapshot(), story());
  await assert.rejects(fresh.generator.start(normalRequest()), /unconfirmed/);
  await assert.rejects(fresh.runs.reset());
  await sql('UPDATE tnv2_comparisons SET payload = ?', [head.payload]);
  await fresh.session.open();
  assert.deepEqual(fresh.runs.list(), original.runs.list());
});

test('process termination leaves a durable streaming gate and expired room handles cannot dispatch', async t => {
  const sql = database(t);
  const active = setup(sql);
  await active.session.open();
  const id = await active.runs.create('festival');
  await confirm(active.runs, id);
  let expired;
  await active.runs.withRoom(id, async (saves, scope) => {
    expired = saves;
    const release = saves.beginGeneration();
    saves.stageGeneration({ ...scope, id: 'stream', createdAt: now, updatedAt: now, deletedAt: null,
      request: [], state: 'streaming', nativeEnd: 'unknown', raw: '', error: null });
    await saves.flush();
    release();
  });
  const fresh = setup(sql);
  await fresh.session.open();
  await assert.rejects(fresh.runs.reset());
  await assert.rejects(fresh.runs.remove(id));
  await fresh.session.hostRestarted();
  const saved = fresh.runs.read(id).data.generations[0];
  assert.equal(saved.nativeEnd, 'host-restarted');
  assert.equal(saved.state, 'interrupted');
  await fresh.runs.remove(id);
  assert.equal(expired.nativeEndUnknown, true);
  await assert.rejects(new Generate(bridge(() => assert.fail()), expired).start(normalRequest()), /unconfirmed/);
});

test('failed pre-dispatch save never calls the host, even when the attempted marker was committed', async t => {
  const sql = database(t);
  let lost = true;
  const store = new SQLiteComparisons(async (query, params) => {
    const result = await sql(query, params);
    if (lost && query.startsWith('UPDATE') && params[2].includes('"nativeEnd":"unknown"')) {
      lost = false;
      throw new Error('lost response');
    }
    return result;
  });
  const { runs, session } = setup(sql, store);
  await session.open();
  const id = await runs.create('reunion');
  await confirm(runs, id);
  let calls = 0;
  await assert.rejects(runs.withRoom(id, async (saves, scope) => {
    const chat = new ChatGeneration(new Generate(bridge(async () => { calls++; }), saves), saves);
    await chat.run(scope, true, chat.offer(scope).targetId);
  }), /送信前/);
  await assert.rejects(runs.remove(id));
  await session.retrySave();
  assert.equal(calls, 0);
  // A reopened app cannot tell if the bridge received this request.
  const fresh = setup(sql);
  await fresh.session.open();
  assert.equal(fresh.normal.nativeEndUnknown, true);
  await assert.rejects(fresh.runs.reset());
  await fresh.session.hostRestarted();
  await fresh.runs.reset();
});

test('same scenario and input reproduce the normal request without sharing accepted history or preferences', async t => {
  const sql = database(t);
  const { runs, session } = setup(sql);
  await session.open();
  const first = await runs.create('archive');
  const second = await runs.create('archive');
  const requests = [];
  for (const id of [first, second]) {
    await confirm(runs, id);
    await runs.withRoom(id, async (saves, scope) => {
      const chat = new ChatGeneration(new Generate(bridge(async request => {
        requests.push(request);
        return { terminal: 'confirmed', content: 'C1: 北窓の下の青い缶です。' };
      }), saves), saves);
      const preview = chat.preview(scope);
      const candidate = await chat.run(scope, true, chat.offer(scope).targetId);
      assert.deepEqual(requests.at(-1), preview.request);
      if (id === first) {
        await chat.accept(scope, candidate.id);
        chat.setContextLength(4096);
        await chat.saveOptions(scope);
      }
    });
  }
  assert.deepEqual(requests[0], requests[1]);
  const fresh = setup(sql);
  await fresh.session.open();
  assert.equal(fresh.runs.read(first).data.messages.length, 62);
  assert.equal(fresh.runs.read(first).data.preferences[0].generation.context, 4096);
  assert.equal(fresh.runs.read(second).data.messages.length, 61);
  assert.deepEqual(fresh.runs.read(second).data.preferences, []);
  assert.equal(fresh.runs.read(second).data.generations[0].turn.resolution, 'open');
  assert.equal(fresh.normal.revision, 0);
});
