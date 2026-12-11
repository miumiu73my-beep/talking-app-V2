import { defaultWorld } from '../src/core/domain/scenario-settings.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCastSelection, aiSpeakers, aiCanControl } from '../src/core/domain/cast-rules.ts';
import { decodeDataset } from '../src/core/domain/validate.ts';
import { meta, story } from './domain-fixture.js';

test('same character can take a different role per scenario; AI selects only assigned NPCs', () => {
  const data = story();
  const cast = data.rooms[0].snapshot.cast;
  for (const control of ['ai-main', 'ai-sub', 'user-only', 'forbidden']) {
    validateCastSelection(data, 'world', { characterId: 'hero', variantId: 'au-hero', control });
    const ai = control === 'ai-main' || control === 'ai-sub';
    assert.equal(aiCanControl(control), ai);
    assert.deepEqual(aiSpeakers([{ ...cast[0], control }]), ai ? ['hero'] : []);
  }
  const second = { ...data.scenarios[0], id: 'second' };
  data.scenarios.push(second);
  data.casts.push({ ...data.casts[0], id: 'cast-2', scenarioId: second.id, control: 'ai-main' });
  assert.equal(decodeDataset(data).rooms[0].snapshot.cast[0].control, 'user-only');
});

test('selection rejects deleted character, foreign AU variant and invalid role', () => {
  const data = story();
  data.worlds.push({ details: defaultWorld(), ...meta('other-au'), name: '別世界', description: '' });
  const selection = { characterId: 'hero', variantId: 'au-hero', control: 'ai-main' };
  assert.throws(() => validateCastSelection(data, 'other-au', selection), /同じ/);
  assert.throws(() => validateCastSelection(data, 'world', { ...selection, control: 'moderator' }), /操作権/);
  data.characters[0].deletedAt = data.characters[0].updatedAt;
  assert.throws(() => validateCastSelection(data, 'world', selection), /配役/);
  assert.equal(decodeDataset(data).rooms.length, 2);
});
