import test from 'node:test';
import assert from 'node:assert/strict';
import { Recovery } from '../src/application/recovery.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { decodeBackup, exportBackup } from '../src/core/domain/backup.ts';
import { exportRoomText } from '../src/core/domain/transcript.ts';
import { meta, now, story } from './domain-fixture.js';

const source = () => {
  const data = story();
  data.generations.push({ ...meta('rescue'), roomId: 'room', branchId: 'root', state: 'interrupted', nativeEnd: 'not-started',
    raw: '途中の応答🌖', error: null, request: [] });
  return data;
};

test('portable backup restores Unicode and candidates and protects the previous revision', async () => {
  const store = new MemoryStorage();
  const saves = new Saves(store);
  const recovery = new Recovery(saves);
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  await saves.flush();
  await recovery.checkpoint('manual', now, '手動');
  const json = await exportBackup(source(), now);
  const preview = await recovery.preview(json);
  assert.equal(preview.candidates, 1);
  await recovery.restorePortable(json, preview.expectedRevision, 'protection', now);
  assert.equal(saves.snapshot().generations[0].raw, '途中の応答🌖');
  const protection = saves.snapshot().checkpoints.find(item => item.id === 'protection');
  assert.equal((await store.load(protection.revision)).data.generations.length, 0);
  const old = await recovery.previewRevision(protection.revision);
  await recovery.restoreRevision(protection.revision, old.expectedRevision, 'undo', now);
  assert.equal(saves.snapshot().generations.length, 0);
  assert.match(exportRoomText(story(), 'room', 'txt'), /花：こんにちは🎆/);
  assert.match(exportRoomText(story(), 'room', 'markdown'), /^# room/);
});

test('invalid checksum, unsupported version and stale preview cannot overwrite live data', async () => {
  const store = new MemoryStorage();
  const saves = new Saves(store);
  const recovery = new Recovery(saves);
  await saves.open();
  const json = await exportBackup(source(), now);
  const corrupt = JSON.parse(json);
  corrupt.payload += ' ';
  await assert.rejects(recovery.restorePortable(JSON.stringify(corrupt), 0, 'guard', now), /checksum/);
  corrupt.version = 99;
  await assert.rejects(decodeBackup(JSON.stringify(corrupt)), /format/);
  saves.edit(data => Object.assign(data, story()));
  await saves.flush();
  await assert.rejects(recovery.restorePortable(json, 0, 'guard', now), /stale/);
  assert.deepEqual((await store.load()).data, story());
});

test('failed replacement retains current data and a durable protection checkpoint', async () => {
  const store = new MemoryStorage();
  const saves = new Saves({
    load: revision => store.load(revision),
    async commit(batch) {
      if (batch.expectedRevision === 2) throw new Error('write failed');
      return store.commit(batch);
    },
  });
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  await saves.flush();
  const recovery = new Recovery(saves);
  await assert.rejects(recovery.restorePortable(await exportBackup(source(), now), 1, 'guard', now), /write failed/);
  assert.equal(saves.state, 'failed');
  const head = await store.load();
  assert.equal(head.data.messages[0].display[0].text, 'こんにちは🎆');
  assert.equal(head.data.generations.length, 0);
  assert.equal(head.data.checkpoints[0].revision, 1);
});

test('an unconfirmed restore keeps the old snapshot available and blocks further writes', async () => {
  const store = new MemoryStorage();
  const saves = new Saves({
    load: revision => store.load(revision),
    async commit(batch) {
      const revision = await store.commit(batch);
      if (revision === 2) throw new Error('reply lost');
      return revision;
    },
  });
  await saves.open();
  await assert.rejects(saves.restore(source(), 0, 'guard', now), /could not be verified/);
  assert.equal(saves.snapshot().rooms.length, 0);
  await assert.rejects(saves.flush(), /not open/);
  assert.equal((await store.load()).data.checkpoints[0].revision, 0);
});

test('text export omits assets and full envelope validates image identity, signature and size', async () => {
  const data = source();
  const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  data.assets.push({ ...meta('image'), roomId: 'room', fileName: 'image.gif', mime: 'image/gif', bytes: atob(gif).length });
  assert.equal((await decodeBackup(await exportBackup(data, now))).omittedAssets, 1);
  const full = await exportBackup(data, now, new Map([['image', gif]]));
  assert.equal((await decodeBackup(full)).images[0].base64, gif);
  await assert.rejects(exportBackup(data, now, new Map([['bad', gif]])), /Unknown/);
  const store = new MemoryStorage();
  const saves = new Saves(store);
  await saves.open();
  await assert.rejects(new Recovery(saves).restorePortable(full, 0, 'guard', now), /Image file restoration/);
  assert.equal((await store.load()).revision, 0);
});

test('a portable restore cannot clear the native generation gate', async () => {
  const store = new MemoryStorage();
  const saves = new Saves(store);
  await saves.open();
  const seeded = source();
  seeded.generations[0].nativeEnd = 'unknown';
  saves.edit(data => Object.assign(data, seeded));
  await saves.flush();
  const recovery = new Recovery(saves);
  await assert.rejects(recovery.restorePortable(await exportBackup(story(), now), 1, 'guard', now), /Confirm host restart/);
  assert.equal((await store.load()).data.generations[0].nativeEnd, 'unknown');
});
