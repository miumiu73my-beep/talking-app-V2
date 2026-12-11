import test from 'node:test';
import assert from 'node:assert/strict';
import { Rooms } from '../src/application/rooms.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { defaultEpisode } from '../src/core/domain/scenario-settings.ts';
import { meta, story } from './domain-fixture.js';

function seed() {
  const data = story();
  data.characters.push({ ...structuredClone(data.characters[0]), id: 'npc' });
  data.casts.push({ ...structuredClone(data.casts[0]), id: 'npc-cast', characterId: 'npc', variantId: null, control: 'ai-sub' });
  data.episodes.push({ ...meta('start'), order: 0, name: '開始', opening: '🌼', scenarioId: 'story', details: defaultEpisode() });
  return data;
}
const request = (id, episodeId = 'start') => ({ id, scenarioId: 'story', episodeId, name: '別の物語' });

test('atomic and idempotent room creation, separate state, unchanged snapshot and no intro messages', async () => {
  const store = new MemoryStorage();
  const saves = new Saves(store);
  await saves.open();
  saves.edit(data => Object.assign(data, seed()));
  await saves.flush();
  const rooms = new Rooms(saves);
  const first = rooms.create(request('first'));
  const same = rooms.create(request('first'));
  assert.equal(first, same);
  await first;
  await rooms.create(request('second', null));
  await rooms.create(request('first'));
  const initial = (await store.load()).data;
  assert.equal(initial.rooms.length, 4);
  assert.equal(initial.branches.length, 4);
  assert.equal(initial.messages.length, 1);
  assert.equal(rooms.detail('first').room.snapshot.episode.opening, '🌼');
  assert.equal(rooms.detail('second').room.snapshot.episode, null);
  saves.edit(data => {
    data.scenarios[0].rules = '変化';
    data.drafts.push({ ...meta('pending'), roomId: 'first', branchId: rooms.detail('first').room.activeBranchId, input: '入力🌼' });
  });
  assert.deepEqual(rooms.detail('first').changes, ['世界観・シナリオ・固定設定']);
  assert.equal(saves.snapshot().drafts.filter(item => item.roomId === 'second').length, 0);
  await rooms.change('first', rooms.detail('first').room.updatedAt, { kind: 'open' });
  await rooms.change('first', rooms.detail('first').room.updatedAt, { kind: 'rename', name: '新しい名前' });
  await rooms.change('first', rooms.detail('first').room.updatedAt, { kind: 'remove' });
  await rooms.change('first', rooms.detail('first').room.updatedAt, { kind: 'restore' });
  assert.equal(rooms.detail('first').room.name, '新しい名前');
  assert.equal(rooms.detail('first').room.snapshot.scenario.rules, '');
  await assert.rejects(rooms.create(request('foreign-room', 'foreign-episode')), /エピソード/);
});

test('room retry preserves one branch and the native stop gate remains enforced', async () => {
  const store = new MemoryStorage();
  let fail = false;
  const saves = new Saves({ load: sync => store.load(sync), commit: batch =>
    fail ? Promise.reject(new Error('offline')) : store.commit(batch) });
  await saves.open();
  saves.edit(data => {
    Object.assign(data, seed());
    data.generations.push({ ...meta('cancelled'), roomId: 'room', branchId: 'root', state: 'stopped',
      nativeEnd: 'unknown', raw: '', error: null, request: [] });
  });
  await saves.flush();
  const rooms = new Rooms(saves);
  fail = true;
  await assert.rejects(rooms.create(request('retry-room')), /offline/);
  assert.equal((await store.load()).data.rooms.length, 2);
  fail = false;
  await rooms.create(request('retry-room'));
  assert.equal((await store.load()).data.branches.filter(item => item.roomId === 'retry-room').length, 1);
  assert.equal(saves.nativeEndUnknown, true);
  await assert.rejects(rooms.change('room', rooms.detail('room').room.updatedAt, { kind: 'remove' }), /終了/);
});

test('creation rejects reserved room ID, mismatched retries and unfinished scenarios', async () => {
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(data => Object.assign(data, seed()));
  const rooms = new Rooms(saves);
  await assert.rejects(rooms.create(request('tnv2-system-diagnostic-room')), /予約/);
  const first = rooms.create(request('shared-key'));
  await assert.rejects(rooms.create({ ...request('shared-key'), name: 'その他' }), /異なる/);
  await first;
  saves.edit(data => { data.casts[1].deletedAt = data.casts[1].updatedAt; });
  await assert.rejects(rooms.create(request('not-ready')), /AI担当/);
  assert.equal(saves.snapshot().rooms.filter(item => item.id === 'shared-key').length, 1);
});
