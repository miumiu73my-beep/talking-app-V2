import test from 'node:test';
import assert from 'node:assert/strict';
import { importLegacy, previewLegacy } from '../src/application/legacy-import.ts';
import { Saves } from '../src/application/saves.ts';
import { convertLegacy } from '../src/core/domain/legacy-conversion.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { now } from './domain-fixture.js';

// Matches the public Ver.1 serializeBackup and acceptTurn formats at 11e9909.
function v1() {
  return { schema: 'layla-talking-story-backup', version: 1, title: '雨🌧️', updatedAt: now, world: '海辺',
    characters: '海という人物', player: 'ユーザーは夏', synopsis: '浜辺で会う', goal: '帰宅', avoidWords: '禁止語',
    memory: '波の音', body: '物語\n台詞', draft: '未送信', prefs: { temperature: 0.8, max_tokens: 768 },
    turns: [{ user: 'こんばんは', reply: 'こんにちは', at: now }],
    pendingCandidate: { user: '入力', text: '未確定' }, activeBranch: { id: 'child', name: '別の展開', parentId: 'main', forkTurn: 1 },
    branches: [{ id: 'main', name: '本編', body: '元の本文', turns: [] }], extraField: '原文のみ' };
}

test('preserves legacy prose and branch provenance, unknown speaker, candidate, and raw JSON', async () => {
  const json = '\uFEFF' + JSON.stringify(v1(), null, 2);
  const { data, record } = await convertLegacy(json, now);
  assert.equal(record.raw, json);
  assert.equal(data.rooms.length, 2);
  assert.deepEqual(record.branches.map(({ sourceId, parentId, forkTurn }) => [sourceId, parentId, forkTurn]),
    [['child', 'main', 1], ['main', null, null]]);
  assert.equal(data.scenarios[0].premise, '浜辺で会う');
  assert.match(data.scenarios[0].rules, /海という人物/);
  assert.equal(data.memories[0].body, '波の音');
  assert.equal(data.drafts[0].input, '未送信');
  assert.equal(data.generations[0].raw, '未確定');
  assert.equal(data.messages[0].display[0].text, '物語\n台詞');
  assert.ok(data.messages.every(message => message.display[0].speakerId === null));
  assert.ok(data.messages.some(message => message.sent?.content === 'こんにちは'));
  assert.match(record.warnings.join('\n'), /prefs.*\n.*extraField/);
  assert.deepEqual(data.preferences, []);
});

test('expands both compact formats and rejects invalid references and versions', async () => {
  const payload = { ...v1(), body: 0, branches: [{ id: 'main', body: 1 }], turns: [] };
  const compact = { schema: payload.schema, version: 2, kind: 'branch-prefix', payload,
    entries: [{ base: null, prefix: 0, suffix: '🌼前' }, { base: 0, prefix: 2, suffix: '後' }] };
  const texts = data => data.messages.map(message => message.display[0].text);
  assert.deepEqual(texts((await convertLegacy(JSON.stringify(compact), now)).data), ['🌼前', '🌼後']);
  const earlier = { ...compact, kind: 'shared-prefix', baseBody: '🌼前',
    payload: { ...payload, body: { prefix: 2, suffix: '前' }, branches: [{ id: 'main', body: { prefix: 2, suffix: '後' } }] } };
  assert.deepEqual(texts((await convertLegacy(JSON.stringify(earlier), now)).data), ['🌼前', '🌼後']);
  compact.entries[1].base = 2;
  await assert.rejects(convertLegacy(JSON.stringify(compact), now), /親参照/);
  await assert.rejects(convertLegacy(JSON.stringify({ ...v1(), version: 99 }), now), /対応する/);
  await assert.rejects(convertLegacy(JSON.stringify({ ...v1(), turns: [{ user: 8 }] }), now), /不正な入力/);
  await assert.rejects(convertLegacy(JSON.stringify({ ...v1(), branches: [{ id: 'child' }] }), now), /重複/);
});

test('checksum-verified Unicode spans keep narration and outbound reply separate from user prelude', async () => {
  const reply = '花火🎆';
  const prelude = '【あなたの入力】\n見て\n\n';
  const span = prelude + reply;
  let h = 2166136261;
  for (let index = 0; index < span.length; index++) h = Math.imul(h ^ span.charCodeAt(index), 16777619);
  const source = { ...v1(), branches: [], body: span, turns: [{ user: '見て', bodyStart: 0, bodyEnd: span.length,
    userPrelude: prelude, replyHash: span.length + ':' + (h >>> 0).toString(16) }] };
  const { data } = await convertLegacy(JSON.stringify(source), now);
  assert.equal(data.messages[1].display[0].text, span);
  assert.equal(data.messages[1].sent.content, reply);
});

test('deduplicates semantically identical JSON across sessions and rejects mismatched preview', async () => {
  const store = new MemoryStorage();
  const saves = new Saves(store);
  await saves.open();
  const input = JSON.stringify(v1());
  const preview = await previewLegacy(saves, input, now);
  assert.equal(preview.duplicate, false);
  await assert.rejects(importLegacy(saves, input, now, 'wrong'), /一致しません/);
  await importLegacy(saves, input, now, preview.fingerprint);
  const reloaded = new Saves(store);
  await reloaded.open();
  const reordered = JSON.stringify(Object.fromEntries(Object.entries(v1()).reverse()), null, 2);
  assert.equal((await previewLegacy(reloaded, reordered, now)).duplicate, true);
  await assert.rejects(importLegacy(reloaded, reordered, now, preview.fingerprint), /移行済み/);
  assert.equal((await store.load()).revision, 1);
});
