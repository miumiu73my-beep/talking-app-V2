import test from 'node:test';
import assert from 'node:assert/strict';
import { Rooms } from '../src/application/rooms.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { defaultEpisode } from '../src/core/domain/scenario-settings.ts';
import { meta, now, story } from './domain-fixture.js';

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

test('E-3: default start and manual creation have identical requests and preserve detailed casts through backup', async () => {
  const { ScenarioCasts } = await import('../src/application/scenario-cast.ts');
  const { Characters } = await import('../src/application/characters.ts');
  const { aiSpeakers } = await import('../src/core/domain/cast-rules.ts');
  const { decodeBackup, exportBackup } = await import('../src/core/domain/backup.ts');
  const { buildRoleplay, fixedRoleplay } = await import('../src/llm/roleplay-prompt.ts');
  const { assembleRequest } = await import('../src/llm/request.ts');
  const data = seed();
  const original = structuredClone(data.rooms);
  const saved = data.scenarios[0];
  saved.defaultEpisodeId = 'start';
  data.characters[1].profile.name = '冬';
  Object.assign(data.casts[0].notes, { relation:'幼なじみ', address:'先生', supplement:'港を知っている' });
  for (const [id, control] of [['夏','user-only'],['海','ai-main'],['空','forbidden']]) {
    const key = 'extra-' + data.characters.length;
    const base = structuredClone(data.characters[0]);
    base.profile.name = id;
    data.characters.push({ ...base, id:key });
    data.casts.push({ ...structuredClone(data.casts[1]), id:'cast-'+key, characterId:key, order:data.casts.length, control });
  }
  data.casts[1].order = 1;
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(draft=>Object.assign(draft,data));
  await saves.flush();
  const rooms = new Rooms(saves);
  const casts = new ScenarioCasts(saves,new Characters(saves));
  const prior = casts.list('story');
  await rooms.create({ ...request('manual'), name:saved.name });
  await casts.save(saves.scenarioRecord('story'),prior);
  const quick = rooms.defaultRequest('story');
  assert.equal(quick.episodeId,'start');
  assert.equal(quick.name,saved.name);
  await Promise.all([rooms.create(quick),rooms.create(quick)]);
  const first = rooms.detail(quick.id).room;
  assert.equal(first.defaultThought,'P2');
  assert.equal(first.snapshot.episode.opening,'🌼');
  assert.equal(first.snapshot.cast[0].profile.description,'別世界');
  assert.deepEqual(first.snapshot.cast[0].notes,prior[0].notes);
  assert.deepEqual(first.snapshot.cast.map(c=>c.control),['user-only','ai-sub','user-only','ai-main','forbidden']);
  assert.deepEqual(aiSpeakers(first.snapshot.cast),['npc','extra-3']);
  const wire = snapshot => assembleRequest(buildRoleplay(snapshot,[],[{message:data.messages[0]}],[],
    fixedRoleplay(snapshot,'headings','natural','A-2-4.3'),'A-2-2.1').parts);
  assert.deepEqual(wire(first.snapshot),wire(rooms.detail('manual').room.snapshot));
  await casts.save(saves.scenarioRecord('story'),prior.slice(0,2));
  saves.edit(d=>{d.scenarios[0].defaultEpisodeId=null;});
  await saves.flush();
  const next = rooms.defaultRequest('story');
  await rooms.create(next);
  assert.equal(rooms.detail(next.id).room.snapshot.episode,null);
  assert.equal(rooms.detail(next.id).room.snapshot.cast.length,2);
  const copy = await decodeBackup(await exportBackup(saves.snapshot(),now));
  assert.deepEqual(copy.dataset.rooms.slice(0,2),original);
  assert.deepEqual(copy.dataset.rooms.find(r=>r.id===quick.id),first);
  assert.equal(copy.dataset.branches.filter(b=>b.roomId===quick.id).length,1);
  assert.deepEqual(copy.dataset.variants,data.variants);
});
