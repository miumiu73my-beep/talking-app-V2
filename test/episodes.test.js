import test from 'node:test';
import assert from 'node:assert/strict';
import { Episodes, blankEpisode } from '../src/application/episodes.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { createRoomSnapshot } from '../src/core/domain/snapshot.ts';
import { story } from './domain-fixture.js';

test('episode ordering, explicit speakers and default are scoped; old room opening remains unchanged', async () => {
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  const app = new Episodes(saves);
  const base = () => saves.scenarioRecord('story');
  const input = { ...blankEpisode(), name: '入口', opening: '朝🌅' };
  input.details.segments.push({ kind: 'dialogue', speakerId: 'hero', body: '作者が設定した台詞' });
  const id = await app.save(base(), undefined, input);
  await app.setDefault(base(), id);
  const copy = await app.duplicate(base(), app.list('story')[0]);
  await app.move(base(), app.list('story').find(item => item.id === copy), -1);
  assert.equal(app.list('story')[0].id, copy);
  const before = saves.snapshot();
  const snapshot = createRoomSnapshot(before, 'story', id);
  saves.edit(data => {
    data.rooms.push({ ...data.rooms[0], id: 'episode-room', activeBranchId: 'episode-root', snapshot });
    data.branches.push({ ...data.branches[0], id: 'episode-root', roomId: 'episode-room' });
  });
  await app.save(base(), app.list('story').find(item => item.id === id), { ...input, opening: '夜' });
  assert.equal(saves.snapshot().rooms.at(-1).snapshot.episode.opening, '朝🌅');
  assert.equal(saves.snapshot().messages.length, before.messages.length);
  await app.remove(base(), app.list('story').find(item => item.id === id));
  assert.equal(app.defaultId('story'), null);
  await app.restore(base(), app.list('story', true)[0]);
  await assert.rejects(app.setDefault(base(), 'foreign'), /このシナリオ/);
  await assert.rejects(app.save(base(), undefined, { ...input, details: { ...input.details,
    segments: [{ kind: 'dialogue', speakerId: 'foreign', body: '話者不明' }] } }), /配役/);
});
