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

test('Japanese candidates keep their format after switching back, restoring and editing', async () => {
  const { gen, start, disk } = await setup('地の文：夕暮れ。');
  gen.setMode(scope, 'name');
  const row = await start();
  assert.equal(row.turn.format, 2);
  gen.setMode(scope, 'number');
  const again = new Saves(disk);
  await again.open();
  const app = new ChatGeneration(new Generate({ connection: () => 'unavailable' }, again), again);
  assert.equal(app.review(scope,row.id).blocked,false);
  await assert.rejects(app.accept(scope, row.id, '花｜台詞：同意します。', true), /操作権/);
  await app.accept(scope, row.id, '地の文：夕陽が沈む。');
  const { data } = await disk.load();
  assert.equal(data.generations[0].raw, '地の文：夕暮れ。');
  assert.equal(data.messages.at(-1).sent.content, '地の文：夕陽が沈む。');
  const { decodeBackup, exportBackup } = await import('../src/core/domain/backup.ts');
  const backup = await exportBackup(data, new Date().toISOString());
  assert.deepEqual((await decodeBackup(backup)).dataset.generations, data.generations);
});

test('wrong-format protected speaker is still a hard violation, not editable into adoption', async () => {
  const { gen, start } = await setup('花｜台詞：勝手に返事をする。');
  gen.setAutoAccept(scope,true);
  const row = await start();
  await assert.rejects(gen.accept(scope,row.id,'N: 夕方。',true), /操作権違反/);
});

test('schema 5 request records survive migration unchanged but reject later format tags', async () => {
  const { start, disk } = await setup('N: 穏やかな朝。');
  await start();
  const { data } = await disk.load();
  const v5 = { ...data, schemaVersion: 5 };
  // Schema 5 predates D-3 budget telemetry. Keep its strict input shape.
  for (const row of v5.generations) { delete row.turn.usage; delete row.turn.historyIds; }
  const { upgradeDataset } = await import('../src/core/domain/upgrade.ts');
  const { decodeDataset } = await import('../src/core/domain/validate.ts');
  const before = structuredClone(v5);
  const upgraded = decodeDataset(upgradeDataset(v5));
  assert.deepEqual(upgraded.generations, v5.generations);
  assert.deepEqual(v5, before);
  v5.generations[0].turn.format = 2;
  assert.throws(() => decodeDataset(upgradeDataset(v5)));
});

test('3436 characters survive a simulated deadline, late events and restart before explicit retry', async () => {
  const { saves, disk } = await setup('');
  const partial = 'N: ' + '波'.repeat(3433);
  let calls = 0;
  let late;
  const port = { connection: () => 'layla-bridge', stream: async (_, emit, signal) => {
    if (++calls > 1) return { terminal: 'confirmed', content: 'N: 静かな港。' };
    emit({type:'content', delta:partial.slice(0,1000)});
    emit({type:'content', delta:partial.slice(1000)});
    late = () => emit({type:'content',delta:'遅延'});
    return new Promise(resolve => signal.addEventListener('abort', () => resolve({ terminal:'confirmed',content:'' })));
  } };
  const reports = [];
  const gen = new ChatGeneration(new Generate(port, saves, {report:r => reports.push(r)}), saves);
  gen.setAutoAccept(scope,true);
  const id = gen.offer(scope).targetId;
  const timeout = await gen.run(scope,true,id,undefined,10);
  late();
  assert.equal(timeout.error,'timeout');
  assert.equal(reports[0].outcome,'timeout');
  assert.equal(timeout.nativeEnd,'unknown');
  assert.equal(timeout.turn.resolution,'open');
  assert.equal(calls,1);
  const reopened = new Saves(disk);
  await reopened.open();
  const engine = new Generate(port,reopened);
  const app = new ChatGeneration(engine,reopened);
  assert.equal(app.blocked,true);
  await assert.rejects(app.accept(scope,timeout.id,undefined,true));
  await assert.rejects(app.run(scope,true,id,timeout.id),/未確認/);
  await engine.hostRestarted();
  const retry = await app.run(scope,true,id,timeout.id);
  assert.equal(calls,2);
  assert.equal(retry.state,'completed');
  assert.deepEqual(timeout.turn.inputs,retry.turn.inputs);
  assert.deepEqual(timeout.request,retry.request);
  const { data } = await disk.load();
  assert.equal(data.generations[0].raw,partial);
  assert.equal(data.messages.filter(m => m.id === id).length,1);
});

test('implicit emotional reactions cannot auto-commit, and revisions are checked again', async () => {
  const { gen, start, disk } = await setup('N: 花の声が震えている。');
  gen.setAutoAccept(scope,true);
  const row = await start();
  assert.equal((await disk.load()).data.generations[0].turn.resolution,'open');
  await assert.rejects(gen.accept(scope,row.id,'N: 全員が出発した。'),/警告/);
  await assert.rejects(gen.accept(scope,row.id,'A1: 頷いた。',true),/操作権/);
  await gen.accept(scope,row.id,'N: 風が吹いた。');
  assert.equal((await disk.load()).data.generations[0].raw,row.raw);
});
