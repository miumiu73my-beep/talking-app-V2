import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { Saves } from '../src/application/saves.ts';
import { Characters } from '../src/application/characters.ts';
import { CharacterTransfer } from '../src/application/character-transfer.ts';
import { readCharacters } from '../src/characters/transfer.ts';
import { sha256 } from '../src/core/domain/backup.ts';
import { story } from './domain-fixture.js';

async function setup() {
  const port = new MemoryStorage();
  const saves = new Saves(port);
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  await saves.flush();
  return { port, saves, service: new CharacterTransfer(saves, new Characters(saves)) };
}

test('portable JSON round trip reassigns IDs and AU references with a duplicate preview', async () => {
  const { saves, service } = await setup();
  const json = await service.export(['hero', 'hero'], 'json', true);
  const preview = await service.preview(json.content, 'json', '');
  assert.equal(preview[0].matches[0].id, 'hero');
  const result = await service.apply();
  assert.deepEqual(result, { created: 1, replaced: 0, variants: 1 });
  const data = saves.snapshot();
  assert.equal(data.characters.length, 2);
  const imported = data.characters[1];
  assert.notEqual(imported.id, 'hero');
  assert.notEqual(data.variants[1].worldId, 'world');
  assert.equal(data.variants[1].characterId, imported.id);
  assert.equal(imported.appearance.iconId, null);
});

test('explicit overwrite protects the previous revision and unmodified rooms', async () => {
  const { saves, port, service } = await setup();
  const raw = '## 設定\n[春:名称≡<日向>]\n<script>文字のまま</script> 🌱\n';
  await service.preview(raw, 'text', '新しい名');
  const result = await service.apply('hero');
  assert.equal(result.replaced, 1);
  const data = saves.snapshot();
  assert.equal(data.characters[0].profile.notes, raw);
  assert.equal(data.rooms[0].snapshot.cast[0].profile.name, '花');
  assert.equal((await port.load(data.checkpoints[0].revision)).data.characters[0].profile.name, '花');
});

test('unknown source is retained separately from profile; invalid, huge and stale previews fail', async () => {
  const { service, saves } = await setup();
  const payload = JSON.stringify({ characters: [{ profile: { name: '波', unsupported: '<b>原文</b>' },
    tags: [], favorite: false, bubbleColor: null, variants: [], id: 'hero' }] });
  const envelope = { format: 'talking-novel-v2-characters', version: 1, payload, checksum: await sha256(payload) };
  assert.match((await readCharacters(JSON.stringify(envelope), 'json', ''))[0].importSource, /原文/);
  await assert.rejects(readCharacters(JSON.stringify({ ...envelope, checksum: 'bad' }), 'json', ''), /チェックサム/);
  await assert.rejects(readCharacters('🌱'.repeat(600000), 'text', ''), /2 MiB/);
  await service.preview(JSON.stringify(envelope), 'json', '');
  saves.edit(data => { data.characters[0].profile.name = '変更'; });
  await assert.rejects(service.apply('hero'), /プレビュー/);
  assert.equal(saves.snapshot().characters[0].profile.notes, '');
});

test('Markdown wraps imported raw text in a fence that cannot be closed by file content', async () => {
  const { service } = await setup();
  const raw = '~~~~\n<img src="file.png">';
  const payload = JSON.stringify({ characters: [{ profile: { name: '霧' },
    tags: [], favorite: false, bubbleColor: null, variants: [], importSource: raw }] });
  const json = JSON.stringify({ format: 'talking-novel-v2-characters', version: 1, payload, checksum: await sha256(payload) });
  await service.preview(json, 'json', '');
  await service.apply();
  const id = service.options().find(item => item.name === '霧').id;
  const file = await service.export([id], 'md', false);
  assert.ok(file.content.startsWith('# キャラクター設定\n\n~~~~~text\n'));
  assert.ok(file.content.includes(raw));
  assert.ok(file.content.endsWith('\n~~~~~\n'));
});

test('common and AU books round-trip separately with legacy fields, rejecting tampered JSON', async () => {
  const { saves, service } = await setup();
  const book = '## 設定\n≡ 波と地図 🌊\n'.repeat(300);
  const variant = book + '\n雪の町';
  saves.edit(data => {
    data.characters[0].profile.notes = book;
    data.variants[0].overrides.notes = variant;
  });
  await saves.flush();
  const { content } = await service.export(['hero'], 'json', true);
  const envelope = JSON.parse(content);
  envelope.payload = envelope.payload.replace('雪の町','別の町');
  await assert.rejects(service.preview(JSON.stringify(envelope),'json',''),/チェックサム/);
  await service.preview(content,'json','');
  await service.apply();
  const data = saves.snapshot();
  assert.deepEqual(data.characters[1].profile,data.characters[0].profile);
  assert.equal(data.characters[1].profile.notes,book);
  assert.equal(data.variants[1].overrides.notes,variant);
  assert.equal(data.rooms[0].snapshot.cast[0].profile.notes,'');
});
