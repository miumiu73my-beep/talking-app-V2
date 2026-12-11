import test from 'node:test';
import assert from 'node:assert/strict';
import { Worlds, blankWorld } from '../src/application/worlds.ts';
import { Variants } from '../src/application/variants.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { story, now } from './domain-fixture.js';

test('World registration is shared, uses optimistic editing and protects live references', async () => {
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  await saves.flush();
  let i = 0;
  const worlds = new Worlds(saves, () => 'new-' + ++i, () => now);
  const variants = new Variants(saves, () => 'variant-new-' + ++i, () => now);
  const id = await variants.createWorld('学園');
  const old = worlds.detail(id);
  await worlds.update(old, { ...blankWorld(), name: '夜の学園' });
  await assert.rejects(worlds.update(old, blankWorld()), /最新/);
  assert.equal(worlds.list('夜')[0].id, id);
  await worlds.remove(worlds.detail(id));
  await worlds.restore(worlds.detail(id));
  assert.ok(worlds.options().some(row => row.id === id));
  await assert.rejects(worlds.remove(worlds.detail('world')), /人物差分 1／ルーム 2/);
  assert.equal(saves.snapshot().rooms[0].snapshot.world.description, '日本語');
});

test('World copy only includes explicitly requested relations and remaps AU references', async () => {
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  const worlds = new Worlds(saves);
  const standalone = await worlds.duplicate(worlds.detail('world'));
  assert.deepEqual(worlds.links(standalone).scenarios, []);
  const full = await worlds.duplicate(worlds.detail('world'), { variants: true, scenarios: true });
  const data = saves.snapshot();
  const scenario = data.scenarios.find(item => item.worldId === full);
  const cast = data.casts.find(item => item.scenarioId === scenario.id);
  const variant = data.variants.find(item => item.id === cast.variantId);
  assert.equal(variant.worldId, full);
  assert.equal(cast.characterId, 'hero');
  assert.equal(data.rooms.length, 2);
});
