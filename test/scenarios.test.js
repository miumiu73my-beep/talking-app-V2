import test from 'node:test';
import assert from 'node:assert/strict';
import { Scenarios, blankScenario } from '../src/application/scenarios.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { defaultEpisode } from '../src/core/domain/scenario-settings.ts';
import { meta, now, story } from './domain-fixture.js';

test('unfinished scenario can be saved: search, stale write, favorite, soft deletion and restore', async () => {
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  let n = 0;
  const service = new Scenarios(saves, () => 'sc-' + ++n, () => now);
  const input = { ...blankScenario(), worldId: 'world', name: '庭🌿' };
  input.story.notes = '長文≡🌿'.repeat(10000);
  input.listing.tags = ['庭', 'ＡＵ', '庭'];
  const id = await service.create(input);
  const first = service.detail(id);
  assert.match(service.readiness(id, null).join(), /AI担当.*ユーザー専用/);
  assert.equal(service.list({ query: '庭', tag: 'au' })[0].id, id);
  await service.favorite(first);
  await assert.rejects(service.update(first, input), /最新/);
  await assert.rejects(service.update(service.detail(id), { ...input, worldId: 'other' }), /世界観/);
  await service.remove(service.detail(id));
  assert.equal(service.list({ deleted: true })[0].id, id);
  await service.restore(service.detail(id));
  assert.equal(service.detail(id).story.notes, input.story.notes);
  assert.equal(service.list({ favorite: true })[0].id, id);
});

test('scenario copies selected records with new identities without copying rooms', async () => {
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  const data = story();
  data.episodes.push({ ...meta('op'), name: '始まり', opening: '月の下。', order: 0, details: defaultEpisode(), scenarioId: 'story' });
  data.scenarios[0].defaultEpisodeId = 'op';
  saves.edit(draft => Object.assign(draft, data));
  const service = new Scenarios(saves);
  const id = await service.duplicate(service.detail('story'), { basic: false, casts: true, episodes: true, display: false, references: false });
  const after = saves.snapshot();
  const cast = after.casts.find(item => item.scenarioId === id);
  assert.notEqual(cast.id, 'cast');
  assert.equal(cast.characterId, 'hero');
  assert.equal(cast.variantId, 'au-hero');
  assert.notEqual(service.detail(id).defaultEpisodeId, 'op');
  assert.equal(after.rooms.length, 2);
  await service.remove(service.detail('story'));
  assert.equal(saves.snapshot().rooms[0].snapshot.scenario.name, '話');
});

test('E-2: name-only world and minimal scenario keep empty fields and writing defaults on edit', async () => {
  const { Worlds, blankWorld } = await import('../src/application/worlds.ts');
  const { createRoomSnapshot } = await import('../src/core/domain/snapshot.ts');
  const { fixedRoleplay } = await import('../src/llm/roleplay-prompt.ts');
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  const worlds = new Worlds(saves);
  const scenarios = new Scenarios(saves);
  await assert.rejects(worlds.create({ ...blankWorld(), name:'　' }), /名前/);
  const worldId = await worlds.create({ ...blankWorld(), name:'島' });
  await worlds.update(worlds.detail(worldId), { ...blankWorld(), name:'夕暮れの島' });
  await assert.rejects(scenarios.create({ ...blankScenario(), name:'潮騒' }), /世界観/);
  await assert.rejects(scenarios.create({ ...blankScenario(), worldId }), /シナリオ名/);
  const id = await scenarios.create({ ...blankScenario(), worldId, name:'潮騒' });
  await scenarios.update(scenarios.detail(id), { ...blankScenario(), worldId, name:'港の潮騒' });
  const snapshot = createRoomSnapshot(saves.snapshot(),id,null);
  assert.equal(snapshot.world.description,'');
  assert.equal(snapshot.scenario.premise,'');
  assert.equal(snapshot.scenario.starting.state,'');
  assert.deepEqual(snapshot.scenario.roleplay, {
    viewpoint:'unspecified', tense:'unspecified', style:'balanced', pace:'normal',
    preset:'standard', initiative:'medium', styleText:'', replySize:'', proportions:'', allowExtras:false, choices:false,
  });
  const fixed = fixedRoleplay(snapshot,'headings','natural','A-2-4.3');
  assert.doesNotMatch(fixed.world, /あらすじ|世界観 |世界の補足|シナリオの自由記述/);
  assert.equal(fixed.opening,'');
});

test('E-2: existing AU, episode, settings and request survive backup, re-save and subsequent catalog edits', async () => {
  const { Worlds } = await import('../src/application/worlds.ts');
  const { decodeBackup, exportBackup } = await import('../src/core/domain/backup.ts');
  const { createRoomSnapshot } = await import('../src/core/domain/snapshot.ts');
  const { fixedRoleplay, buildRoleplay } = await import('../src/llm/roleplay-prompt.ts');
  const { assembleRequest } = await import('../src/llm/request.ts');
  const data = story();
  const world = data.worlds[0], scenario = data.scenarios[0];
  Object.assign(world, { description:'潮の町' });
  Object.assign(world.details, { era:'明治', setting:'見張り台', notes:'別の補足', glossary:'潮待ち', rules:'船を守る' });
  Object.assign(scenario, { premise:'帆船を探す', goal:'港へ戻る', defaultEpisodeId:'op' });
  Object.assign(scenario.story, { background:'背景のみ', notes:'  自由記述の原文\n', relationships:'幼なじみ' });
  Object.assign(scenario.starting, { state:'霧深い朝', notes:'手紙を持っている', place:'石段' });
  Object.assign(scenario.roleplay, { style:'novel', viewpoint:'third', tense:'past', pace:'slow', proportions:'会話重視' });
  data.episodes.push({ ...meta('op'), scenarioId:'story', name:'第一幕', opening:'鐘が鳴った。', order:0,
    details:{ ...defaultEpisode(), state:'出航直前' } });
  data.rooms[0].snapshot = createRoomSnapshot(data,'story','op');
  function request(snapshot) {
    const fixed = fixedRoleplay(snapshot,'headings','natural','A-2-4.3');
    return assembleRequest(buildRoleplay(snapshot,[],[{ message:data.messages[0] }],[],fixed,'A-2-2.1').parts);
  }
  const original = request(data.rooms[0].snapshot);
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  const backup = await decodeBackup(await exportBackup(data, now));
  await saves.restore(backup.dataset,saves.revision,'checkpoint',now);
  const worlds = new Worlds(saves), scenarios = new Scenarios(saves);
  const w = worlds.detail('world'), s = scenarios.detail('story');
  await worlds.update(w,{ name:w.name, description:w.description, details:w.details });
  await scenarios.update(s,s);
  assert.deepEqual(request(createRoomSnapshot(saves.snapshot(),'story','op')),original);
  const updated = scenarios.detail('story');
  await scenarios.update(updated, { ...updated, premise:'新しい概要', starting:{ ...updated.starting, state:'晴れた朝' } });
  await worlds.update(worlds.detail('world'), { name:w.name, description:'新しい世界', details:w.details });
  const {dataset} = await decodeBackup(await exportBackup(saves.snapshot(),now,new Map()));
  for (const key of ['characters','variants','casts','episodes','rooms','messages']) assert.deepEqual(dataset[key],data[key]);
  assert.deepEqual(request(dataset.rooms[0].snapshot),original);
  const next = createRoomSnapshot(dataset,'story','op');
  assert.deepEqual(next.world.details,world.details);
  assert.deepEqual(next.scenario.story,scenario.story);
  assert.deepEqual(next.scenario.roleplay,scenario.roleplay);
  assert.deepEqual(next.scenario.starting,{ ...scenario.starting,state:'晴れた朝' });
  assert.equal(dataset.scenarios[0].defaultEpisodeId,'op');
  const system = request(next)[0].content;
  assert.match(system,/新しい世界.*見張り台.*別の補足.*新しい概要.*背景のみ.*自由記述の原文.*晴れた朝.*手紙を持っている.*鐘が鳴った。.*出航直前/s);
  assert.doesNotMatch(system,/潮の町|帆船を探す|霧深い朝/);
});
