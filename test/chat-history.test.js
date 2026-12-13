import test from 'node:test';
import assert from 'node:assert/strict';
import { Chat } from '../src/application/chat.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { meta, story } from './domain-fixture.js';

async function sample() {
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  const data = story();
  const base = data.messages[0];
  data.messages.push({ ...base, id: 'later', sequence: 1 });
  data.branches.push({ ...meta('child'), roomId: 'room', name: '別展開', fork: { branchId: 'root', messageId: base.id } });
  data.messages.push({ ...base, id: 'child-entry', branchId: 'child', sequence: 1, sent: { role: 'user', content: '別の送信文' } });
  data.rooms[0].activeBranchId = 'child';
  saves.edit(draft => Object.assign(draft, data));
  await saves.flush();
  return { saves, chat: new Chat(saves) };
}

test('paged branch history separates peers, rooms, deleted anchors and sent text', async () => {
  const { chat, saves } = await sample();
  const { scope } = chat.open('room');
  const newest = chat.page(scope, { limit: 1 });
  assert.equal(newest.count, 2);
  assert.equal(newest.rows[0].id, 'child-entry');
  const older = chat.page(scope, { before: newest.before, limit: 1 });
  assert.equal(older.rows[0].id, 'message');
  assert.equal(chat.page(scope, { after: older.after }).rows[0].id, 'child-entry');
  assert.deepEqual(chat.sent(scope).map(row => row.content), ['別の表現', '別の送信文']);
  assert.equal(chat.page(chat.open('other-room').scope).count, 0);
  assert.throws(() => chat.open('other-room', 'child'), /分岐/);
  newest.rows[0].display[0].text = '画面だけ';
  assert.notEqual(chat.page(scope).rows.at(-1).display[0].text, '画面だけ');
  saves.edit(data => { data.messages[0].deletedAt = data.messages[0].updatedAt; });
  assert.deepEqual(chat.page(scope).rows.map(row => row.id), ['child-entry']);
});

test('local confirmation appends a single immutable input without fabricating send history', async () => {
  const { chat, saves } = await sample();
  const input = { ...chat.open('room').scope, id: 'input', text: '  次へ🌙\n' };
  await Promise.all([chat.confirm(input), chat.confirm(input)]);
  await chat.confirm(input);
  const match = chat.page(input).rows.filter(message => message.id === input.id);
  assert.equal(match.length, 1);
  assert.equal(match[0].display[0].text, input.text);
  assert.equal(match[0].sent, null);
  assert.equal(saves.snapshot().generations.length, 0);
  await assert.rejects(chat.confirm({ ...input, text: '置換' }), /確定ID/);
});

test('search and transcript use only the selected timeline and do not disclose sent text', async () => {
  const { chat, saves } = await sample();
  saves.edit(data => {
    const base = data.messages.find(row => row.id === 'later');
    data.messages.push({ ...base, id: 'parent-extra', sequence: 2, display: [{ ...base.display[0], text: '親のみ' }] });
  });
  const { scope } = chat.open('room');
  assert.deepEqual(chat.search(scope, '親のみ', null), []);
  const hits = chat.search(scope, 'こんにちは', 'hero');
  assert.equal(hits.length, 2);
  assert.equal(chat.focus(scope, hits[1].sequence).rows.at(-1).id, 'child-entry');
  const exported = chat.transcript(scope, 'markdown').content;
  assert.match(exported, /花：こんにちは🎆/);
  assert.doesNotMatch(exported, /親のみ|別の送信文/);
});
