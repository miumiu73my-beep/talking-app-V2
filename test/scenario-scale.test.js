import test from 'node:test';
import assert from 'node:assert/strict';
import { Saves } from '../src/application/saves.ts';
import { Scenarios } from '../src/application/scenarios.ts';
import { Rooms } from '../src/application/rooms.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { story } from './domain-fixture.js';

test('home-sized projections do not clone full datasets or write for 600 long scenarios and rooms', async t => {
  const data = story();
  for (let i = 0; i < 600; i++) {
    const scenario = structuredClone(data.scenarios[0]);
    const room = structuredClone(data.rooms[0]);
    scenario.id = 'story-' + i;
    scenario.name = '夜 ' + i;
    scenario.story.notes = '長い設定🌙'.repeat(700);
    room.id = 'room-' + i;
    room.activeBranchId = 'branch-' + i;
    room.snapshot.scenario.id = scenario.id;
    data.scenarios.push(scenario);
    data.rooms.push(room);
    data.branches.push({ ...data.branches[0], id: room.activeBranchId, roomId: room.id });
  }
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(draft => Object.assign(draft, data));
  await saves.flush();
  saves.snapshot = () => { throw new Error('一覧では全データを複製しない'); };
  const scenarios = new Scenarios(saves);
  const rooms = new Rooms(saves);
  const started = performance.now();
  assert.equal(scenarios.list({ worldId: 'world' }).length, 601);
  assert.ok(scenarios.list({ query: '夜 4' }).length > 0);
  assert.equal(rooms.list().length, 602);
  assert.equal(scenarios.list().some(item => 'notes' in item), false);
  assert.equal(saves.revision, 1);
  t.diagnostic('Cloud projection reads ' + Math.round(performance.now() - started) + ' ms');
});
