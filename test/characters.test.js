import test from 'node:test';
import assert from 'node:assert/strict';
import { Saves } from '../src/application/saves.ts';
import { Characters } from '../src/application/characters.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { blankProfile } from '../src/core/domain/profile.ts';
import { createRoomSnapshot } from '../src/core/domain/snapshot.ts';
import { now, story } from './domain-fixture.js';

const info = (name, extra = {}) => ({ profile: { ...blankProfile(name), ...extra }, tags: [' 旅 ', '旅', 'ＡＵ'], favorite: false });

test('same names, normalized search, favorite, sorting, duplicate and deletion', async () => {
  const port = new MemoryStorage();
  const saves = new Saves(port);
  await saves.open();
  let id = 0;
  const chars = new Characters(saves, { now: () => now, newId: () => 'char-' + ++id });
  const a = await chars.create(info('花🌼', { aliases: 'ハナ' }));
  const b = await chars.create(info('花🌼'));
  assert.notEqual(a, b);
  assert.equal(chars.list({ query: 'ﾊﾅ', tag: 'au' }).length, 1);
  const copy = await chars.duplicate(a, chars.detail(a).updatedAt);
  await chars.favorite(a, chars.detail(a).updatedAt, true);
  await chars.update(copy, chars.detail(copy).updatedAt, info('別', { notes: '長文🌼'.repeat(10000) }));
  assert.equal(chars.list({ favorites: true })[0].id, a);
  assert.equal(chars.detail(a).profile.notes, '');
  assert.equal(chars.list({ sort: 'recent' })[0].id, a);
  await chars.delete(a, chars.detail(a).updatedAt);
  assert.equal(chars.list({ deleted: true })[0].id, a);
  await chars.restore(a, chars.detail(a).updatedAt);
  assert.equal(chars.list().length, 3);
  assert.equal((await port.load()).data.characters.length, 3);
});

test('rejects stale edit and deleted cast creation, preserving old snapshot', async () => {
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  await saves.flush();
  const chars = new Characters(saves, { now: () => now });
  const stale = chars.detail('hero');
  await chars.update('hero', stale.updatedAt, info('新しい花'));
  await assert.rejects(chars.update('hero', stale.updatedAt, info('古い編集')), /最新/);
  await chars.delete('hero', chars.detail('hero').updatedAt);
  assert.throws(() => createRoomSnapshot(saves.snapshot(), 'story', null), /deleted/);
  assert.equal(saves.snapshot().rooms[0].snapshot.cast[0].profile.name, '花');
});

test('write failures retain pending changes in memory without reporting success', async () => {
  const disk = new MemoryStorage();
  let fail = true;
  const saves = new Saves({ load: () => disk.load(), commit: batch => {
    if (fail) return Promise.reject(new Error('SQLite unavailable'));
    return disk.commit(batch);
  } });
  await saves.open();
  const chars = new Characters(saves, { now: () => now, newId: () => 'new-char' });
  await assert.rejects(chars.create(info('保存待ち')), /SQLite unavailable/);
  assert.equal(chars.state, 'failed');
  assert.equal(chars.detail('new-char').profile.name, '保存待ち');
  assert.equal((await disk.load()).data.characters.length, 0);
  fail = false;
  await chars.retry();
  assert.equal(chars.state, 'saved');
  assert.equal((await disk.load()).data.characters[0].id, 'new-char');
});

test('simple book keeps free text, detailed settings and old rooms independently', async () => {
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  await saves.flush();
  const service = new Characters(saves);
  const basic = { profile: blankProfile('晴'), tags: [], favorite: false };
  assert.deepEqual(service.detail(await service.create(basic)).profile, basic.profile);
  const hero = service.detail('hero');
  const notes = '  ## メモ\n≡ 雨🌧️\n'.repeat(1200);
  await service.update(hero.id, hero.updatedAt, { ...basic, profile: { ...hero.profile, notes } });
  assert.deepEqual(service.detail('hero').profile, { ...hero.profile, notes });
  assert.equal(saves.snapshot().rooms[0].snapshot.cast[0].profile.notes, '');
  const { fixedRoleplay } = await import('../src/llm/roleplay-prompt.ts');
  assert.ok(fixedRoleplay(createRoomSnapshot(saves.snapshot(), 'story', null)).cast.includes(JSON.stringify(notes)));
  await assert.rejects(service.create(info('   ')), /キャラクター名/);
});

test('E-1: basic edits and backup restore preserve detailed profiles, AU inheritance and existing room prompts', async () => {
  const { decodeBackup, exportBackup } = await import('../src/core/domain/backup.ts');
  const { buildRoleplay, fixedRoleplay } = await import('../src/llm/roleplay-prompt.ts');
  const { assembleRequest } = await import('../src/llm/request.ts');
  const data = story();
  const original = data.characters[0];
  for (const key of Object.keys(original.profile)) {
    if (key !== 'name') original.profile[key] = key + 'の旧設定';
  }
  original.tags = ['港'];
  original.favorite = true;
  original.appearance.bubbleColor = '#123abc';
  Object.assign(data.variants[0].overrides, { firstPerson: 'おれ', voice: '', notes: null });
  for (const room of data.rooms) room.snapshot = createRoomSnapshot(data, 'story', null);
  const request = snapshot => {
    const fixed = fixedRoleplay(snapshot, 'headings', 'natural', 'A-2-4.3');
    return assembleRequest(buildRoleplay(snapshot, [], [{ message: data.messages[0] }], [], fixed, 'A-2-2.1').parts);
  };
  const before = request(data.rooms[0].snapshot);
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  const backup = await decodeBackup(await exportBackup(data, now));
  await saves.restore(backup.dataset, saves.revision, 'checkpoint', now);
  const chars = new Characters(saves);
  const hero = chars.detail('hero');
  assert.deepEqual(hero, original);
  await chars.update(hero.id, hero.updatedAt, hero);
  assert.deepEqual(request(createRoomSnapshot(saves.snapshot(), 'story', null)), before);
  const current = chars.detail('hero');
  const profile = { ...original.profile, notes: '港の灯台守。', firstPerson: '私', voice: '丁寧', dialogueSamples: '「お帰りなさい」' };
  await chars.update(hero.id, current.updatedAt, { profile, tags: current.tags, favorite: current.favorite });
  const { dataset } = await decodeBackup(await exportBackup(saves.snapshot(), now));
  assert.deepEqual(dataset.characters[0], { ...original, profile, updatedAt: chars.detail('hero').updatedAt });
  assert.deepEqual(dataset.variants, data.variants);
  assert.deepEqual(dataset.rooms, data.rooms);
  assert.deepEqual(request(dataset.rooms[0].snapshot), before);
  const next = createRoomSnapshot(dataset, 'story', null);
  assert.deepEqual(next.cast[0].profile, { ...profile, firstPerson: 'おれ', voice: '', description: '別世界' });
  const prompt = request(next)[0].content;
  assert.ok(!prompt.includes('丁寧'));
  for (const value of ['おれ', profile.notes, profile.dialogueSamples]) assert.equal(prompt.split(value).length, 2);
});
