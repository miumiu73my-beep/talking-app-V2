import test from 'node:test';
import assert from 'node:assert/strict';
import { Generate } from '../src/application/generate.ts';
import { ChatGeneration } from '../src/application/chat-generation.ts';
import { Saves } from '../src/application/saves.ts';
import { Chat } from '../src/application/chat.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { story } from './domain-fixture.js';

const scope = { roomId: 'room', branchId: 'root' };
async function setup(raw) {
  const disk = new MemoryStorage();
  let fail = false;
  const saves = new Saves({ load: rev => disk.load(rev),
    commit: batch => fail ? Promise.reject(new Error('offline disk')) : disk.commit(batch) });
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  await saves.flush();
  const gen = new ChatGeneration(new Generate({ connection: () => 'layla-bridge',
    stream: async () => ({ content: raw, terminal: 'confirmed' }) }, saves), saves);
  const chat = new Chat(saves);
  const input = text => chat.confirm({ ...scope, id: 'input-' + text.length, text });
  await input('合成入力');
  const start = () => gen.run(scope, true, gen.prepare(scope).targetId);
  return { disk, saves, gen, chat, input, start, fail: value => { fail = value; } };
}

test('manual revised acceptance preserves original and request, commits one answer, and hides a failed commit', async () => {
  const { gen, chat, start, disk, fail } = await setup('N: 風が吹いた。');
  const candidate = await start();
  fail(true);
  await assert.rejects(gen.accept(scope, candidate.id, 'N: 夜風が吹いた。'), /offline/);
  assert.equal(chat.page(scope).count, 2);
  assert.doesNotMatch(chat.transcript(scope, 'txt').content, /夜風/);
  fail(false);
  await chat.retry();
  await assert.rejects(gen.accept(scope, candidate.id), /処理できません/);
  const { data } = await disk.load();
  assert.equal(data.messages.length, 3);
  assert.equal(data.messages.at(-1).sent.content, 'N: 夜風が吹いた。');
  const stored = data.generations[0];
  assert.equal(stored.raw, 'N: 風が吹いた。');
  assert.deepEqual(stored.request, candidate.request);
  assert.equal(stored.turn.acceptedId, data.messages.at(-1).id);
  assert.equal(chat.page(scope).count, 3);
});

test('adoption rejects clearly forbidden source even on edit and refuses stale conversations', async () => {
  const blocked = await setup('C1: 勝手に話した。');
  const invalid = await blocked.start();
  await assert.rejects(blocked.gen.accept(scope, invalid.id, 'N: 朝。', true), /操作権違反/);
  await blocked.gen.discard(scope, invalid.id);
  assert.equal((await blocked.disk.load()).data.generations[0].turn.resolution, 'discarded');
  const stale = await setup('N: 朝。');
  const old = await stale.start();
  await stale.input('別の進行指示');
  await assert.rejects(stale.gen.accept(scope, old.id), /末尾/);
  await assert.rejects(stale.gen.accept({ roomId: 'other-room', branchId: 'other-root' }, old.id), /候補/);
});

test('auto mode accepts clean results only and an explicit acknowledgement is required for a warning', async () => {
  const clean = await setup('N: 風が止んだ。');
  clean.gen.setAutoAccept(scope, true);
  await clean.start();
  assert.equal((await clean.disk.load()).data.generations[0].turn.resolution, 'accepted');
  const warning = await setup('N: 花が頷いた。');
  warning.gen.setAutoAccept(scope, true);
  const candidate = await warning.start();
  assert.equal((await warning.disk.load()).data.generations[0].turn.resolution, 'open');
  await assert.rejects(warning.gen.accept(scope, candidate.id), /警告/);
  await warning.gen.accept(scope, candidate.id, undefined, true);
  assert.equal((await warning.disk.load()).data.generations[0].turn.resolution, 'accepted');
});

test('an altered prior visible context invalidates acceptance and retry even when the input ID matches', async () => {
  const { saves, gen, start } = await setup('N: 同じ末尾の物語。');
  const candidate = await start();
  saves.edit(data => { data.messages[0].deletedAt = data.messages[0].updatedAt; });
  await saves.flush();
  await assert.rejects(gen.accept(scope, candidate.id), /末尾/);
  assert.throws(() => gen.offer(scope, candidate.id), /再試行/);
});
