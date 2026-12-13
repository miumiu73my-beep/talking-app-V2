import test from 'node:test';
import assert from 'node:assert/strict';
import { openingParts } from '../src/ui/chat-opening.ts';
import { defaultEpisode } from '../src/core/domain/scenario-settings.ts';
import { story } from './domain-fixture.js';

test('author opening is projected from the saved snapshot with explicit speaker and no mutation', () => {
  const { snapshot } = story().rooms[0];
  assert.equal(openingParts(snapshot), null);
  snapshot.episode = { id: 'intro', name: '夕方', opening: '<em>設定🌙</em>', details: defaultEpisode() };
  snapshot.episode.details.segments.push({ kind: 'dialogue', speakerId: 'hero', body: '作者による台詞' });
  const first = openingParts(snapshot);
  assert.deepEqual(openingParts(snapshot), first);
  assert.equal(first.prose[0], '<em>設定🌙</em>');
  assert.deepEqual(first.authored[0], { kind: 'dialogue', name: '花', body: '作者による台詞' });
});
