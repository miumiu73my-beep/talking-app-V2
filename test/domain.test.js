import { defaultWorld } from '../src/core/domain/scenario-settings.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProfile } from '../src/core/domain/profile.ts';
import { createRoomSnapshot } from '../src/core/domain/snapshot.ts';
import { decodeDataset, InvalidDataset } from '../src/core/domain/validate.ts';
import { story, meta } from './domain-fixture.js';

test('validated round trip preserves Japanese, emoji, display and sent content', () => {
  const data = story();
  assert.deepEqual(decodeDataset(JSON.parse(JSON.stringify(data))), data);
});

test('AU fields override individually and room snapshots survive catalog edits', () => {
  const data = story();
  data.characters[0].profile.name = '新しい名前';
  assert.deepEqual(data.rooms[0].snapshot.cast[0].profile, { ...blankProfile('花'), description: '別世界', voice: '' });
  assert.equal(createRoomSnapshot(data, 'story', null).cast[0].profile.name, '新しい名前');
  assert.equal(decodeDataset(data), data);
});

for (const [name, mutate] of [
  ['foreign AU', d => { d.worlds.push({ details: defaultWorld(), ...meta('other-world'), name: '別', description: '' }); d.variants[0].worldId = 'other-world'; }],
  ['foreign character', d => { d.messages[0].display[0].speakerId = 'stranger'; }],
  ['foreign branch', d => { d.messages[0].branchId = 'other-root'; }],
  ['foreign memory', d => { d.memories.push({ ...meta('memory'), roomId: 'room', branchId: 'other-root', kind: 'important', body: '事実', author: 'user', userConfirmed: true }); }],
  ['AI controls user-only speaker', d => { d.messages[0].origin = 'ai'; d.messages[0].sent.role = 'assistant'; }],
  ['invalid timestamp', d => { d.rooms[0].createdAt = '2026-02-30T00:00:00.000Z'; }],
  ['unknown version', d => { d.schemaVersion++; }],
  ['unsafe path', d => { d.assets.push({ ...meta('image'), roomId: null, fileName: '../bad.png', bytes: 1, mime: 'image/png' }); }],
  ['duplicate ID', d => { d.rooms[0].id = 'world'; }],
  ['foreign branch fork', d => { d.branches[1].fork = { branchId: 'root', messageId: 'message' }; }],
  ['cyclic branch', d => { d.branches[0].fork = { branchId: 'root', messageId: 'message' }; }],
]) {
  test('rejects ' + name, () => {
    const data = story();
    mutate(data);
    assert.throws(() => decodeDataset(data), InvalidDataset);
  });
}
