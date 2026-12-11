import test from 'node:test';
import assert from 'node:assert/strict';
import { ScenarioCasts } from '../src/application/scenario-cast.ts';
import { Characters } from '../src/application/characters.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { createRoomSnapshot } from '../src/core/domain/snapshot.ts';
import { defaultCast, defaultWorld } from '../src/core/domain/scenario-settings.ts';
import { meta, story } from './domain-fixture.js';

test('cast editor uses explicit same-world variant, preserves roles and tombstones historical rooms', async () => {
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  const data = story();
  data.characters.push({ ...structuredClone(data.characters[0]), id: 'npc' });
  data.worlds.push({ ...meta('other-world'), name: '別', description: '', details: defaultWorld() });
  data.variants.push({ ...structuredClone(data.variants[0]), id: 'other-variant', worldId: 'other-world' });
  saves.edit(draft => Object.assign(draft, data));
  const service = new ScenarioCasts(saves, new Characters(saves));
  const slots = [{ characterId: 'npc', variantId: null, control: 'user-only', notes: defaultCast() },
    { characterId: 'hero', variantId: 'au-hero', control: 'ai-main', notes: { ...defaultCast(), address: '先生' } }];
  const base = saves.scenarioRecord('story');
  assert.deepEqual(service.variants('hero', 'world').map(item => item.id), ['au-hero']);
  await assert.rejects(service.save(base, [slots[0], slots[0]]), /重複/);
  await assert.rejects(service.save(base, [{ ...slots[1], variantId: 'other-variant' }]), /同じ/);
  await service.save(base, slots);
  assert.equal(service.list('story')[0].characterId, 'npc');
  const current = saves.snapshot();
  assert.equal(current.rooms[0].snapshot.cast[0].control, 'user-only');
  assert.equal(createRoomSnapshot(current, 'story', null).cast[1].notes.address, '先生');
  await assert.rejects(service.save(base, []), /最新/);
  saves.edit(draft => { draft.characters[1].deletedAt = draft.characters[1].updatedAt; });
  await assert.rejects(service.save(saves.scenarioRecord('story'), slots), /配役できません/);
  await service.save(saves.scenarioRecord('story'), [slots[1]]);
  assert.ok(saves.snapshot().casts.find(item => item.characterId === 'npc').deletedAt);
});
