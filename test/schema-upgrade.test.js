import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SQLiteStorage } from '../src/adapters/sqlite-storage.ts';
import { Saves } from '../src/application/saves.ts';
import { Recovery } from '../src/application/recovery.ts';
import { decodeBackup, exportBackup, sha256 } from '../src/core/domain/backup.ts';
import { decodeDataset } from '../src/core/domain/validate.ts';
import { story, meta, now } from './domain-fixture.js';

function v1() {
  const data = story();
  const short = ({ name, description, voice }) => ({ name, description, voice });
  return { ...data, schemaVersion: 1,
    characters: data.characters.map(({ appearance, favorite, tags, profile, ...rest }) => ({ ...rest, profile: short(profile) })),
    variants: data.variants.map(({ appearance, overrides, ...rest }) => ({ ...rest, overrides: short(overrides) })),
    rooms: data.rooms.map(room => ({ ...room, snapshot: { ...room.snapshot, cast: room.snapshot.cast
      .map(({ appearance, profile, ...member }) => ({ ...member, profile: short(profile) })) } })),
  };
}

async function backupV1(data) {
  const payload = JSON.stringify({ dataset: data, createdAt: now, mode: 'text', images: [], omittedAssets: 0 });
  return JSON.stringify({ format: 'talking-novel-v2-backup', version: 1, payload, checksum: await sha256(payload) });
}

test('STEP 2 text backup and room snapshot upgrade without touching original text', async () => {
  const old = v1();
  const json = await backupV1(old);
  const result = await decodeBackup(json);
  assert.equal(result.dataset.schemaVersion, 2);
  assert.equal(result.dataset.characters[0].profile.description, '共通');
  assert.equal(result.dataset.characters[0].profile.voice, '穏やか');
  assert.equal(result.dataset.characters[0].profile.age, '');
  assert.equal(result.dataset.rooms[0].snapshot.cast[0].profile.description, '別世界');
  assert.equal(result.dataset.variants[0].overrides.voice, '');
  assert.equal(result.dataset.variants[0].overrides.age, null);
  old.characters[0].profile.age = 'unexpected';
  await assert.rejects(decodeBackup(await backupV1(old)), /schema/);
});

test('mixed SQLite journal upgrades historical revisions and rolls back safely', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE tnv2_journal (revision INTEGER PRIMARY KEY, operation_id TEXT UNIQUE, payload TEXT); PRAGMA user_version = 1;');
  const rows = Object.entries(v1()).filter(([, value]) => Array.isArray(value))
    .flatMap(([collection, values]) => values.map(record => ({ collection, id: record.id, record })));
  const raw = JSON.stringify(rows);
  db.prepare('INSERT INTO tnv2_journal VALUES (1, ?, ?)').run('step-2', raw);
  const port = new SQLiteStorage(async (query, params = []) => {
    const statement = db.prepare(query);
    if (/^SELECT|^PRAGMA user_version$/.test(query)) return statement.all(...params);
    statement.run(...params);
    return [];
  });
  const saves = new Saves(port);
  await saves.open();
  saves.edit(data => { data.characters[0].profile.age = '数百歳'; });
  await saves.flush();
  assert.equal((await port.load()).data.characters[0].profile.age, '数百歳');
  const recovery = new Recovery(saves);
  const preview = await recovery.previewRevision(1);
  await recovery.restoreRevision(1, preview.expectedRevision, 'before-restore', now);
  assert.equal((await port.load()).data.characters[0].profile.age, '');
  assert.equal(db.prepare('SELECT payload FROM tnv2_journal WHERE revision=1').get().payload, raw);
  db.prepare('INSERT INTO tnv2_journal VALUES (5, ?, ?)').run('bad', '{"schemaVersion":77,"changes":[]}');
  await assert.rejects(port.load(), /unsupported/);
  assert.equal((await port.load(1)).data.characters[0].profile.name, '花');
});

test('text backup strips image references from base, variant and historical cast', async () => {
  const data = story();
  for (const appearance of [data.characters[0].appearance, data.variants[0].appearance, data.rooms[0].snapshot.cast[0].appearance]) {
    appearance.iconId = 'icon';
  }
  assert.throws(() => decodeDataset(data), /reference/);
  data.assets.push({ ...meta('icon'), mime: 'image/png', fileName: 'icon.png', bytes: 8, roomId: null });
  decodeDataset(data);
  const { dataset, omittedAssets } = await decodeBackup(await exportBackup(data, now));
  assert.equal(dataset.assets.length, 0);
  assert.equal(omittedAssets, 1);
  assert.equal(dataset.rooms[0].snapshot.cast[0].appearance.iconId, null);
  assert.equal(data.characters[0].appearance.iconId, 'icon');
});
