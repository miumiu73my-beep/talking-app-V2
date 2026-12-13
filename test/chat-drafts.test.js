import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatDrafts } from '../src/application/chat-drafts.ts';
import { Chat } from '../src/application/chat.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { meta, story } from './domain-fixture.js';

const scope = { roomId: 'room', branchId: 'root' };
const empty = { input: '', mode: 'free', actorId: null, position: null };
async function setup() {
  const disk = new MemoryStorage();
  const batches = [];
  let fail = false;
  const saves = new Saves({ load: rev => disk.load(rev), commit: batch => {
    batches.push(batch);
    return fail ? Promise.reject(new Error('offline')) : disk.commit(batch);
  } });
  await saves.open();
  saves.edit(data => {
    Object.assign(data, story());
    data.branches.push({ ...meta('child'), name: '別', roomId: 'room', fork: { branchId: 'root', messageId: 'message' } });
  });
  await saves.flush();
  const chat = new Chat(saves);
  return { saves, chat, disk, batches, fail: value => { fail = value; } };
}

test('debounced input saves only a draft, isolates scopes, and restores mode and position', async () => {
  const { saves, chat, disk, batches } = await setup();
  const drafts = new ChatDrafts(chat, 5);
  const baseline = saves.snapshot;
  saves.snapshot = () => { throw new Error('draft update must not clone a full dataset'); };
  drafts.update(scope, { ...empty, input: '古い' });
  const latest = { input: '新しい🌱\n', mode: 'thought', actorId: 'hero', position: { messageId: 'message', offset: 7 } };
  drafts.update(scope, latest);
  await new Promise(resolve => {
    const unsubscribe = drafts.subscribe(() => {
      if (drafts.state(scope) === 'saved') { unsubscribe(); resolve(); }
    });
  });
  saves.snapshot = baseline;
  assert.equal(batches.length, 2);
  assert.deepEqual(batches[1].changes.map(change => change.collection), ['drafts']);
  const fresh = new Saves(disk);
  await fresh.open();
  const newDrafts = new ChatDrafts(new Chat(fresh));
  assert.deepEqual(newDrafts.value(scope, empty), latest);
  assert.deepEqual(newDrafts.value({ ...scope, branchId: 'child' }, empty), empty);
  assert.deepEqual(newDrafts.value({ roomId: 'other-room', branchId: 'other-root' }, empty), empty);
});

test('confirmation keeps the prior durable draft on failure and retries atomic clearing only once', async () => {
  const { chat, disk, fail, batches } = await setup();
  const drafts = new ChatDrafts(chat);
  const request = { ...scope, id: 'reply', text: '確定予定🌱', mode: 'action', actorId: 'hero' };
  drafts.update(scope, { ...empty, input: request.text, mode: request.mode, actorId: request.actorId });
  await drafts.save(scope);
  fail(true);
  await assert.rejects(chat.confirm(request), /offline/);
  assert.deepEqual(chat.pendingInput(scope), request);
  assert.equal(chat.page(scope).count, 1);
  assert.doesNotMatch(chat.transcript(scope, 'txt').content, /確定予定/);
  let durable = (await disk.load()).data;
  assert.equal(durable.drafts[0].input, request.text);
  assert.equal(durable.messages.length, 1);
  await assert.rejects(chat.confirm({ ...request, id: 'other' }), /保留中/);
  fail(false);
  await chat.confirm(request);
  await chat.confirm(request);
  durable = (await disk.load()).data;
  assert.equal(durable.messages.filter(item => item.id === 'reply').length, 1);
  assert.equal(durable.drafts[0].input, '');
  assert.deepEqual(batches.at(-1).changes.map(change => change.collection).sort(), ['drafts', 'messages']);
});

test('confirmation does not clone the dataset and refuses a foreign actor or a previously used public ID', async () => {
  const { saves, chat, disk, batches } = await setup();
  const baseline = saves.snapshot;
  saves.snapshot = () => { throw new Error('confirming one input must not clone a full dataset'); };
  const request = { ...scope, id: 'targeted-confirmation', text: '  🌙長い原稿\n' + '一文字'.repeat(1000), mode: 'free' };
  await assert.rejects(chat.confirm({ ...request, actorId: 'wrong-id' }), /担当/);
  await assert.rejects(chat.confirm({ ...request, id: 'world' }), /確定ID/);
  assert.equal(chat.pendingInput(scope), undefined);
  await chat.confirm(request);
  await chat.confirm(request);
  saves.snapshot = baseline;
  assert.equal(batches.length, 2);
  assert.deepEqual(batches[1].changes.map(change => change.collection), ['messages', 'drafts']);
  const persisted = (await disk.load()).data;
  assert.equal(persisted.messages.at(-1).display[0].text, request.text);
  assert.equal(persisted.messages.at(-1).sent, null);
});
