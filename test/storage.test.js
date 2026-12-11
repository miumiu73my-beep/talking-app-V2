import { defaultWorld } from '../src/core/domain/scenario-settings.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SQLiteStorage } from '../src/adapters/sqlite-storage.ts';
import { Saves } from '../src/application/saves.ts';
import { StorageConflict } from '../src/application/ports/storage.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { meta, story } from './domain-fixture.js';

function sqlite(t) {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  const sql = async (query, params = []) => {
    const statement = database.prepare(query);
    if (/^SELECT|^PRAGMA user_version$/.test(query)) return statement.all(...params);
    statement.run(...params);
    return [];
  };
  return { store: new SQLiteStorage(sql), database, sql };
}

for (const [name, setup] of [['memory', () => new MemoryStorage()], ['SQLite', t => sqlite(t).store]]) {
  test(name + ': saves only changed records and restores drafts and partial candidates', async t => {
    const port = setup(t);
    const batches = [];
    const saves = new Saves({
      load: () => port.load(),
      commit: batch => { batches.push(batch); return port.commit(batch); },
    });
    await saves.open();
    saves.edit(data => Object.assign(data, story()));
    await saves.flush();
    saves.edit(data => {
      data.drafts.push({ ...meta('draft'), roomId: 'room', branchId: 'root', input: 'まだ🌕' });
      data.generations.push({ ...meta('candidate'), roomId: 'room', branchId: 'root',
        state: 'interrupted', nativeEnd: 'not-started', request: [], error: null, raw: '候補🌕' });
    });
    await saves.flush();
    assert.equal(saves.revision, 2);
    assert.deepEqual(batches[1].changes.map(change => change.collection).sort(), ['drafts', 'generations']);
    assert.deepEqual((await port.load()).data, saves.snapshot());
    assert.deepEqual((await port.load(1)).data, story());
  });

  test(name + ': concurrent writers reject stale revision without losing draft', async t => {
    const port = setup(t);
    const first = new Saves(port);
    const second = new Saves(port);
    await Promise.all([first.open(), second.open()]);
    first.edit(data => Object.assign(data, story()));
    second.edit(data => data.worlds.push({ details: defaultWorld(), ...meta('other'), name: '別', description: '' }));
    await first.flush();
    await assert.rejects(second.flush(), StorageConflict);
    assert.equal(second.state, 'failed');
    assert.equal(second.snapshot().worlds[0].name, '別');
    assert.equal((await port.load()).data.worlds[0].name, '花火🎆');
  });
}

test('failed acknowledgement retains changes, retry is idempotent and drains concurrent edits', async () => {
  const store = new MemoryStorage();
  let fail = true;
  const saves = new Saves({
    load: () => store.load(),
    async commit(batch) {
      const revision = await store.commit(batch);
      if (fail) throw new Error('lost response');
      return revision;
    },
  });
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  const flush = saves.flush();
  saves.edit(data => { data.worlds[0].name = '追加'; });
  assert.equal(saves.flush(), flush);
  await assert.rejects(flush, /lost response/);
  assert.equal(saves.snapshot().worlds[0].name, '追加');
  assert.equal(saves.revision, 0);
  fail = false;
  await saves.flush();
  assert.equal(saves.revision, 2);
  assert.equal((await store.load()).data.worlds[0].name, '追加');
});

test('auto-save and protected user memory', async () => {
  const store = new MemoryStorage();
  let notify;
  const committed = new Promise(resolve => { notify = resolve; });
  const saves = new Saves({
    load: () => store.load(),
    async commit(batch) { const revision = await store.commit(batch); notify(); return revision; },
  });
  await saves.open();
  saves.edit(data => {
    Object.assign(data, story());
    data.memories.push({ ...meta('memory'), roomId: 'room', branchId: 'root',
      kind: 'important', body: '原文', author: 'user', userConfirmed: true });
  });
  assert.throws(() => saves.edit(data => { data.memories[0].body = '変更'; }, 'ai'), /protected/);
  saves.autosave(1);
  await committed;
  await saves.flush();
  assert.equal((await store.load()).data.memories[0].body, '原文');
});

test('SQLite detects journal holes and unknown schema versions', async t => {
  const { store, database, sql } = sqlite(t);
  assert.equal((await store.load()).revision, 0);
  database.exec("INSERT INTO tnv2_journal VALUES (2, 'gap', '[]')");
  await assert.rejects(store.load(), /revision sequence/);
  database.exec('PRAGMA user_version = 99');
  await assert.rejects(new SQLiteStorage(sql).load(), /Unsupported SQLite schema/);
});
