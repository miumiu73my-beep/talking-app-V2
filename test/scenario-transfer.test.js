import test from 'node:test';
import assert from 'node:assert/strict';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { ScenarioTransfer } from '../src/application/scenario-transfer.ts';
import { Scenarios } from '../src/application/scenarios.ts';
import { Characters } from '../src/application/characters.ts';
import { defaultEpisode } from '../src/core/domain/scenario-settings.ts';
import { meta, story } from './domain-fixture.js';

const flags = { casts: true, episodes: true, profiles: true, variants: true };
async function build(seed = true) {
  const port = new MemoryStorage();
  const saves = new Saves(port);
  await saves.open();
  if (seed) saves.edit(data => {
    Object.assign(data, story());
    const details = defaultEpisode();
    details.segments.push({ kind: 'dialogue', speakerId: 'hero', body: 'イントロ🌙' });
    data.episodes.push({ ...meta('start'), scenarioId: 'story', name: '入り口', order: 0, details, opening: '朝' });
    data.scenarios[0].defaultEpisodeId = 'start';
    data.drafts.push({ ...meta('draft'), roomId: 'room', branchId: 'root', input: '出力禁止の下書き' });
  });
  return { port, saves, transfer: new ScenarioTransfer(saves, new Scenarios(saves), new Characters(saves)) };
}

test('scenario portability excludes conversation and remaps World, cast variants, episode and authors', async () => {
  const source = await build();
  const exported = await source.transfer.export(['story'], 'json', flags);
  assert.doesNotMatch(exported.content, /出力禁止の下書き|こんにちは🎆|other-room/);
  const target = await build(false);
  const preview = await target.transfer.preview(exported.content, 'json', '', '');
  assert.equal(preview.people.length, 1);
  await target.transfer.apply([{ sourceId: preview.people[0].id, kind: 'new' }]);
  const current = target.saves.snapshot();
  assert.notEqual(current.worlds[0].id, 'world');
  assert.notEqual(current.characters[0].id, 'hero');
  assert.equal(current.casts[0].characterId, current.characters[0].id);
  assert.equal(current.variants[0].worldId, current.worlds[0].id);
  assert.equal(current.episodes[0].details.segments[0].speakerId, current.characters[0].id);
  assert.equal(current.scenarios[0].defaultEpisodeId, current.episodes[0].id);
  assert.equal(current.rooms.length, 0);
  assert.equal(current.drafts.length, 0);
});

test('explicit overwrite protects old snapshots and never auto-merges names', async () => {
  const original = await build();
  const file = await original.transfer.export(['story'], 'json', flags);
  const target = await build();
  target.saves.edit(data => { data.characters[0].profile.name = '既存'; data.scenarios[0].name = '旧設定'; });
  await target.saves.flush();
  const overview = await target.transfer.preview(file.content, 'json', '', '');
  await assert.rejects(target.transfer.apply([], 'story'), /すべて/);
  const link = { sourceId: overview.people[0].id, kind: 'update', targetId: 'hero' };
  await target.transfer.apply([link], 'story');
  const state = target.saves.snapshot();
  assert.equal(state.characters[0].profile.name, '花');
  assert.equal(state.scenarios[0].worldId, 'world');
  assert.equal(state.rooms[0].snapshot.cast[0].profile.name, '花');
  assert.equal(state.episodes.filter(item => item.deletedAt).length, 1);
  const before = await target.port.load(state.checkpoints[0].revision);
  assert.equal(before.data.scenarios[0].name, '旧設定');
  assert.equal(before.data.characters[0].profile.name, '既存');
});

test('rejects damaged or oversized files and keeps free input literally', async () => {
  const { transfer, saves } = await build(false);
  await assert.rejects(transfer.preview('{"format":"talking-novel-v2-scenarios"}', 'json', '', ''), /チェックサム/);
  await assert.rejects(transfer.preview('🌿'.repeat(1_100_000), 'text', '名', 'AU'), /4 MiB/);
  const raw = '# 設定\n<script>≡🌙</script>';
  await transfer.preview(raw, 'text', '題名', 'AU');
  await transfer.apply([]);
  assert.equal(saves.snapshot().scenarios[0].story.notes, raw);
});

test('profiles may be omitted only with explicit existing links; TXT retains AU text', async () => {
  const { transfer, saves } = await build();
  const file = await transfer.export(['story'], 'json', { ...flags, profiles: false, variants: false });
  const preview = await transfer.preview(file.content, 'json', '', '');
  assert.equal(preview.profiles, false);
  await assert.rejects(transfer.apply([{ sourceId: preview.people[0].id, kind: 'new' }]), /本文のない/);
  await transfer.apply([{ sourceId: preview.people[0].id, kind: 'reuse', targetId: 'hero' }]);
  assert.equal(saves.snapshot().characters.length, 1);
  assert.equal(saves.snapshot().casts.at(-1).variantId, null);
  assert.match((await transfer.export(['story'], 'txt', flags)).content, /別世界/);
});
