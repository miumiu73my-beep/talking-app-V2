import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareInput } from '../src/chat/composer.ts';
import { decodeDataset } from '../src/core/domain/validate.ts';
import { story, meta } from './domain-fixture.js';

test('composer preserves source and enforces character IDs while separating progression directions', () => {
  const room = story().rooms[0];
  const player = room.snapshot.cast[0];
  room.snapshot.cast.push({ ...player, characterId: 'same-name-ai', control: 'ai-main' });
  assert.throws(() => prepareInput(room.snapshot, '台詞', 'dialogue', 'same-name-ai'), /ユーザー専用/);
  assert.throws(() => prepareInput(room.snapshot, ' ', 'action', 'hero'), /入力/);
  const prepared = prepareInput(room.snapshot, '心の声🌼\n ', 'thought', 'hero');
  assert.deepEqual(prepared.display, [{ kind: 'thought', speakerId: 'hero', text: '心の声🌼\n ' }]);
  const direction = prepareInput(room.snapshot, 'AIに登場してほしい', 'direction', 'same-name-ai');
  assert.equal(direction.composition.actorId, null);
  assert.equal(direction.display[0].kind, 'narration');
});

test('imported composition cannot forge a character or impersonate AI authorship', () => {
  const data = story();
  const good = prepareInput(data.rooms[0].snapshot, 'こんにちは', 'dialogue', 'hero');
  data.messages.push({ ...data.messages[0], ...meta('new-input'), sequence: 1, ...good, sent: null });
  decodeDataset(data);
  data.messages[1].origin = 'ai';
  assert.throws(() => decodeDataset(data), /composition/);
});
