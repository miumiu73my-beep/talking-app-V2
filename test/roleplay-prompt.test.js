import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoleplay, fixedRoleplay } from '../src/llm/roleplay-prompt.ts';
import { assembleRequest } from '../src/llm/request.ts';
import { story, meta } from './domain-fixture.js';

test('the snapshot produces stable Japanese fixed sections without display metadata', () => {
  const data = story();
  const snapshot = data.rooms[0].snapshot;
  snapshot.scenario.rules = '火を消してはいけない';
  snapshot.scenario.display.backgroundId = 'internal-image-id';
  snapshot.episode = { id: 'secret-id', name: '朝', opening: '作者の最初の一文', details: {
    time: '早朝', place: '港', segments: [], intro: '', state: '', situation: '', dialogue: '', action: '', narration: '', notes: '',
  }};
  const message = { ...data.messages[0], display: [{ kind: 'narration', speakerId: null, text: '  港へ行こう🌅\n' }],
    composition: { mode: 'direction', actorId: null } };
  const make = () => buildRoleplay(snapshot, [], [{ message }]).parts;
  const before = assembleRequest(make());
  snapshot.scenario.display.chatStyle = 'novel';
  snapshot.cast[0].appearance.bubbleColor = '#ee0000';
  data.characters[0].profile.name = '現在の名前';
  assert.deepEqual(assembleRequest(make()), before);
  assert.equal(before[1].content, '進行指示\n  港へ行こう🌅\n');
  assert.match(before[0].content, /火を消してはいけない|別世界/);
  assert.equal(before[0].content.split('作者の最初の一文').length, 2);
  assert.doesNotMatch(before[0].content, /#ee0000|internal-image-id|secret-id|au-hero|現在の名前/);
  assert.match(fixedRoleplay(snapshot, 'compact').rules, /^≡/);
  assert.deepEqual(Object.keys(fixedRoleplay(snapshot)), ['rules', 'world', 'cast', 'opening']);
});
