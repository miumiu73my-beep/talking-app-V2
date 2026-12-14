import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SQLiteStorage } from '../src/adapters/sqlite-storage.ts';
import { Saves } from '../src/application/saves.ts';
import { Recovery } from '../src/application/recovery.ts';
import { decodeBackup, exportBackup, sha256 } from '../src/core/domain/backup.ts';
import { decodeDataset } from '../src/core/domain/validate.ts';
import { story, meta, now } from './domain-fixture.js';

function v2() {
  const data = story();
  return { ...data, schemaVersion: 2,
    worlds: data.worlds.map(({ details, ...record }) => record),
    scenarios: data.scenarios.map(({ listing, story, roleplay, starting, display, defaultEpisodeId, loreIds, importSource, ...record }) => record),
    casts: data.casts.map(({ order, notes, ...record }) => record),
    rooms: data.rooms.map(({ favorite, lastUsedAt, snapshot, ...record }) => {
      const { world: { details, ...world }, scenario: { story, roleplay, starting, display, loreIds, coverId, ...scenario }, cast } = snapshot;
      return { ...record, snapshot: { world, scenario, episode: null, cast: cast.map(({ notes, ...member }) => member) } };
    }),
  };
}

function v1() {
  const data = v2();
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
  assert.equal(result.dataset.schemaVersion, 6);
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
  const oldWorld = { ...v2().worlds[0], description: '更新した現在の世界' };
  const rawV2 = JSON.stringify({ schemaVersion: 2, changes: [{ collection: 'worlds', id: oldWorld.id, record: oldWorld }] });
  db.prepare('INSERT INTO tnv2_journal VALUES (2, ?, ?)').run('step-3', rawV2);
  const priorV3 = { ...story().messages[0], sent: { role: 'user', content: '送信履歴は維持' } };
  const v3 = JSON.stringify({ schemaVersion: 3, changes: [{ collection: 'messages', id: priorV3.id, record: priorV3 }] });
  db.prepare('INSERT INTO tnv2_journal VALUES (3, ?, ?)').run('step-4', v3);
  const composed = { ...story().messages[0], id: 'old-unsent', sequence: 1, sent: null,
    composition: { mode: 'dialogue', actorId: 'hero' } };
  const v4 = JSON.stringify({ schemaVersion: 4, changes: [{ collection: 'messages', id: composed.id, record: composed }] });
  db.prepare('INSERT INTO tnv2_journal VALUES (4, ?, ?)').run('step-5', v4);
  const v5 = JSON.stringify({ schemaVersion: 5, changes: [{ collection: 'messages', id: composed.id, record: composed }] });
  db.prepare('INSERT INTO tnv2_journal VALUES (5, ?, ?)').run('step-6', v5);
  const port = new SQLiteStorage(async (query, params = []) => {
    const statement = db.prepare(query);
    if (/^SELECT|^PRAGMA user_version$/.test(query)) return statement.all(...params);
    statement.run(...params);
    return [];
  });
  const saves = new Saves(port);
  await saves.open();
  assert.equal(saves.snapshot().messages[0].sent.content, '送信履歴は維持');
  const backup3 = await decodeBackup(await backupV1({ ...story(), schemaVersion: 3 }));
  assert.equal(backup3.dataset.schemaVersion, 6);
  const backup4 = await decodeBackup(await backupV1({ ...story(), schemaVersion: 4 }));
  assert.equal(backup4.dataset.schemaVersion, 6);
  const backup5 = await decodeBackup(await backupV1({ ...story(), schemaVersion: 5 }));
  assert.equal(backup5.dataset.schemaVersion, 6);
  assert.deepEqual((await port.load(5)).data.messages[1], composed);
  assert.deepEqual((await port.load(4)).data.messages[1], composed);
  assert.equal(saves.snapshot().worlds[0].description, '更新した現在の世界');
  assert.equal(saves.snapshot().rooms[0].snapshot.world.description, '日本語');
  const old = await decodeBackup(await backupV1(v2()));
  assert.equal(old.dataset.scenarios[0].roleplay.preset, 'standard');
  saves.edit(data => { data.characters[0].profile.age = '数百歳'; });
  await saves.flush();
  assert.equal((await port.load()).data.characters[0].profile.age, '数百歳');
  const recovery = new Recovery(saves);
  const preview = await recovery.previewRevision(1);
  await recovery.restoreRevision(1, preview.expectedRevision, 'before-restore', now);
  assert.equal((await port.load()).data.characters[0].profile.age, '');
  assert.equal(db.prepare('SELECT payload FROM tnv2_journal WHERE revision=1').get().payload, raw);
  db.prepare('INSERT INTO tnv2_journal VALUES (9, ?, ?)').run('bad', '{"schemaVersion":77,"changes":[]}');
  assert.equal(db.prepare('SELECT payload FROM tnv2_journal WHERE revision=2').get().payload, rawV2);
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
  data.scenarios[0].display.backgroundId = 'icon';
  data.rooms[0].snapshot.scenario.coverId = 'icon';
  decodeDataset(data);
  const { dataset, omittedAssets } = await decodeBackup(await exportBackup(data, now));
  assert.equal(dataset.assets.length, 0);
  assert.equal(omittedAssets, 1);
  assert.equal(dataset.scenarios[0].display.backgroundId, null);
  assert.equal(dataset.rooms[0].snapshot.scenario.coverId, null);
  assert.equal(dataset.rooms[0].snapshot.cast[0].appearance.iconId, null);
  assert.equal(data.characters[0].appearance.iconId, 'icon');
});
