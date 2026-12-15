import test from 'node:test';
import assert from 'node:assert/strict';
import { CharacterImages } from '../src/application/character-images.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { bubbleColor, bubbleInk, rasterInfo } from '../src/core/domain/raster.ts';
import { exportBackup, decodeBackup } from '../src/core/domain/backup.ts';
import { createRoomSnapshot } from '../src/core/domain/snapshot.ts';
import { now, story } from './domain-fixture.js';

const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nmj8AAAAASUVORK5CYII=', 'base64'));

test('raster metadata rejects executable or oversized content before decode', () => {
  assert.equal(rasterInfo(png).width, 1);
  assert.throws(() => rasterInfo(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), /PNG/);
  const huge = png.slice();
  new DataView(huge.buffer).setUint32(16, 50000);
  assert.throws(() => rasterInfo(huge), /ピクセル/);
  assert.equal(bubbleColor('hana'), bubbleColor('hana'));
  assert.equal(bubbleInk('#ffffff'), '#000000');
  assert.equal(bubbleInk('#000000'), '#ffffff');
});

test('write and read-back precede publication; dedup, backup omission and snapshots hold', async () => {
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  await saves.flush();
  const files = new Map();
  let writes = 0;
  let fail = true;
  const images = new CharacterImages(saves, {
    async write(name, bytes) { writes++; files.set(name, bytes); },
    async read(name) { return fail ? null : files.get(name) ?? null; },
  }, async bytes => bytes);
  await assert.rejects(images.add(saves.readCharacter('hero'), png, 'icon'), /読み戻し/);
  assert.equal(saves.readCharacter('hero').appearance.iconId, null);
  fail = false;
  await images.add(saves.readCharacter('hero'), png, 'icon');
  const id = saves.readCharacter('hero').appearance.iconId;
  saves.edit(data => { data.rooms[0].name = 'existing'; data.rooms.push({
    ...data.rooms[0], id: 'new-room', activeBranchId: 'new-branch', snapshot: createRoomSnapshot(data, 'story', null),
  }); data.branches.push({ ...data.branches[0], id: 'new-branch', roomId: 'new-room' }); });
  await saves.flush();
  await images.add(saves.readCharacter('hero'), png, 'gallery');
  assert.equal(writes, 2);
  assert.deepEqual((await images.display(id)).bytes, png);
  await images.update(saves.readCharacter('hero'), appearance => { appearance.iconId = null; });
  assert.equal(saves.snapshot().rooms.at(-1).snapshot.cast[0].appearance.iconId, id);
  assert.equal(saves.snapshot().assets.length, 1);
  const backup = await decodeBackup(await exportBackup(saves.snapshot(), now));
  assert.equal(backup.dataset.characters[0].appearance.imageIds.length, 0);
  assert.equal(backup.dataset.rooms.at(-1).snapshot.cast[0].appearance.iconId, null);
  const full = await decodeBackup(await exportBackup(saves.snapshot(), now, new Map([[id, Buffer.from(png).toString('base64')]])));
  assert.equal(full.dataset.rooms.at(-1).snapshot.cast[0].appearance.iconId, id);
  assert.equal(full.images[0].assetId, id);
  fail = true;
  assert.equal(await images.display(id), null);
});

test('concurrent writers stage independent image files and never overwrite a shared file', async () => {
  const port = new MemoryStorage();
  const seed = new Saves(port);
  await seed.open();
  seed.edit(data => Object.assign(data, story()));
  await seed.flush();
  const left = new Saves(port);
  const right = new Saves(port);
  await Promise.all([left.open(), right.open()]);
  const staged = new Map();
  const files = { async write(name, bytes) { assert.equal(staged.has(name), false); staged.set(name, bytes); },
    async read(name) { return staged.get(name) ?? null; } };
  const services = [left, right].map(session => new CharacterImages(session, files, async bytes => bytes));
  const result = await Promise.allSettled(services.map((service, index) =>
    service.add([left, right][index].readCharacter('hero'), png, 'icon')));
  assert.equal(result.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(staged.size, 2);
  const durable = await port.load();
  assert.equal(durable.data.assets.length, 1);
  assert.ok(staged.has(durable.data.assets[0].fileName));
  assert.equal(durable.data.characters[0].appearance.iconId, durable.data.assets[0].id);
  assert.equal(durable.data.rooms[0].snapshot.cast[0].appearance.iconId, null);
});

test('a new character and verified icon share a single commit, read failure publishes neither', async () => {
  const { Characters } = await import('../src/application/characters.ts');
  const disk = new MemoryStorage();
  const saves = new Saves(disk);
  await saves.open();
  const service = new Characters(saves);
  let readable = false;
  const images = new CharacterImages(saves, { async write() {}, async read() { return readable ? png : null; } }, async bytes => bytes);
  const create = () => service.create(story().characters[0], () => images.prepare(png, 'icon'));
  await assert.rejects(create(), /読み戻し/);
  assert.equal(service.list().length, 0);
  readable = true;
  const id = await create();
  const { revision, data } = await disk.load();
  assert.equal(revision, 1);
  assert.equal(service.detail(id).appearance.iconId, data.assets[0].id);
});
