import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatGeneration, normalOptions } from '../src/application/chat-generation.ts';
import { Chat } from '../src/application/chat.ts';
import { Rooms } from '../src/application/rooms.ts';
import { Generate } from '../src/application/generate.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { decodeBackup, exportBackup } from '../src/core/domain/backup.ts';
import { initialQuality } from '../src/llm/quality-preset.ts';
import { story, meta, now } from './domain-fixture.js';

const first = { roomId: 'room', branchId: 'root' };
const second = { roomId: 'other-room', branchId: 'other-root' };
async function open(disk) {
  const saves = new Saves(disk);
  await saves.open();
  const requests = [];
  const engine = new Generate({
    connection: () => 'layla-bridge',
    stream: async messages => {
      requests.push(messages);
      return { content: '凪「おはようございます。」', terminal: 'confirmed' };
    },
  }, saves);
  return { saves, chat: new ChatGeneration(engine, saves, normalOptions), requests };
}

test('D-1 updates only the selected room choice and retains old preferences and unsaved edits separately', async () => {
  const disk = new MemoryStorage();
  const { saves, chat } = await open(disk);
  const data = story();
  const quality = { ...initialQuality(data.rooms[0].snapshot.scenario), preset: 'fast' };
  const rooms = [
    { roomId: first.roomId, format: 'name', quality, thoughtPolicy: 'P2' },
    { roomId: second.roomId, format: 'natural', quality },
  ];
  data.preferences.push({ ...meta('prefs'), appearance: 'light', replyLength: 'long',
    generation: { context: 16384, rooms } });
  saves.edit(d => Object.assign(d,data));
  await saves.flush();
  const old = (await decodeBackup(await exportBackup(saves.snapshot(),now))).dataset;
  assert.equal(chat.thoughtPolicy(first),'P2');
  assert.equal(chat.thoughtPolicy(second),'P1');
  assert.equal(chat.hasPolicy(first),false);
  assert.equal(chat.promptVersion(first),'A-2-4.3');
  chat.setContextLength(4096);
  chat.setThoughtPolicy(first,'P1');
  chat.setMode(first,'number');
  chat.setQuality(first,{...quality,preset:'quality'});
  await chat.saveChoice(first,{autoAccept:true});
  await chat.saveChoice(first,{promptVersion:'A-2-4.1'});
  await chat.saveChoice(second,{autoAccept:false});
  const reloaded = await open(disk);
  const restored = reloaded.chat;
  assert.equal(restored.authorized,false);
  assert.equal(restored.contextLength,16384);
  assert.equal(restored.hasPolicy(second),true);
  assert.equal(restored.autoAccept(second),false);
  assert.equal(restored.autoAccept(first),true);
  assert.equal(restored.autoAccept({...first,branchId:'fork'}),true);
  assert.equal(restored.promptVersion(first),'A-2-4.1');
  assert.equal(restored.promptVersion(second),'A-2-4.3');
  assert.equal(restored.mode(first),'name');
  assert.equal(restored.quality(first).preset,'fast');
  assert.equal(restored.thoughtPolicy(first),'P2');
  assert.equal(restored.thoughtPolicy(second),'P1');
  assert.equal(chat.thoughtPolicy(first),'P1');
  const current = reloaded.saves.snapshot();
  const backup = (await decodeBackup(await exportBackup(current,now))).dataset;
  assert.deepEqual(backup.preferences,current.preferences);
  assert.deepEqual(backup.rooms,old.rooms);
  assert.deepEqual(backup.messages,old.messages);
  assert.deepEqual(backup.preferences[0].generation.rooms.find(r=>r.roomId===second.roomId),{...rooms[1],autoAccept:false});
  await reloaded.saves.restore(old,reloaded.saves.revision,'checkpoint',now);
  assert.equal(restored.hasPolicy(first),false);
  assert.equal(restored.promptVersion(first),'A-2-4.3');
  assert.equal(restored.thoughtPolicy(first),'P2');
});

test('D-1 changes cached instructions immediately, persists with explicit options and auto-saves a clean reply', async () => {
  const disk = new MemoryStorage();
  const { saves, chat } = await open(disk);
  await new Rooms(saves).harbor('port');
  const room = saves.roomRecord('port');
  const scope = { roomId:'port', branchId:room.activeBranchId };
  await new Chat(saves).confirm({...scope,id:'first',mode:'dialogue',text:'おはよう',actorId:room.snapshot.cast[2].characterId});
  const fixed = () => chat.preview(scope).request[0].content;
  const original = fixed();
  assert.match(original,/凪「おはよう。」/);
  await chat.saveChoice(scope,{promptVersion:'A-2-4.1'});
  assert.match(fixed(),/必要な人の台詞だけ/);
  assert.equal(chat.hasPolicy(scope),false);
  await chat.saveChoice(scope,{promptVersion:'A-2-4.3'});
  assert.equal(fixed(),original);
  await chat.saveChoice(scope,{promptVersion:'A-2-4.2'});
  const revised = fixed();
  assert.match(revised,/同じ行/);
  await chat.saveChoice(scope,{autoAccept:true});
  chat.setThoughtPolicy(scope,'P1');
  await chat.saveOptions(scope);
  const next = await open(disk);
  assert.equal(next.chat.thoughtPolicy(scope),'P1');
  const generated = await next.chat.run(scope,true,'first');
  assert.equal(next.requests[0][0].content,revised);
  const persisted = (await disk.load()).data;
  assert.equal(persisted.generations[0].turn.resolution,'accepted');
  assert.equal(persisted.messages.at(-1).generationId,generated.id);
  assert.equal(persisted.messages.at(-1).sent.content,generated.raw);
  assert.equal(persisted.messages.length,2);
});

test('D-1 rejects invalid saved choices and keeps failed writes retryable', async () => {
  const disk = new MemoryStorage();
  let fail = false;
  const { saves,chat } = await open({load:()=>disk.load(),commit:batch=>fail?Promise.reject(Error('offline')):disk.commit(batch)});
  saves.edit(d=>Object.assign(d,story()));
  await saves.flush();
  await assert.rejects(chat.saveChoice(first,{promptVersion:'A-2-4.4'}));
  await assert.rejects(chat.saveChoice(first,{autoAccept:'false'}));
  assert.equal(chat.hasPolicy(first),false);
  fail = true;
  await assert.rejects(chat.saveChoice(first,{autoAccept:true}),/offline/);
  assert.equal(saves.state,'failed');
  assert.equal((await open(disk)).chat.hasPolicy(first),false);
  fail = false;
  await saves.flush();
  assert.equal((await open(disk)).chat.autoAccept(first),true);
});
