import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatGeneration } from '../src/application/chat-generation.ts';
import { generationLabels } from '../src/ui/chat-generation-view.ts';
import { Generate } from '../src/application/generate.ts';
import { Saves } from '../src/application/saves.ts';
import { MockLlm } from '../src/adapters/mock-llm.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { story } from './domain-fixture.js';

test('live candidates and controls are scoped; stopping leaves the native gate and never adopts raw output', async () => {
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  let emit;
  const running = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const port = new MockLlm((_messages, receive) => { emit = receive; running.resolve(); return finish.promise; });
  const service = new ChatGeneration(new Generate(port, saves), saves);
  const scope = { roomId: 'room', branchId: 'root' };
  const other = { roomId: 'other-room', branchId: 'other-root' };
  const active = service.runMock(scope);
  await running.promise;
  emit({ type: 'content', delta: '合成🌙' });
  assert.equal(service.live(scope).raw, '合成🌙');
  assert.equal(service.live(other), null);
  service.stop(other);
  assert.equal(service.live(scope).phase, 'streaming');
  service.stop(scope);
  await active;
  emit({ type: 'content', delta: '遅延' });
  finish.resolve({ content: '遅延', terminal: 'confirmed' });
  assert.equal(service.blocked, true);
  assert.match(generationLabels(undefined, service.blocked), /未確認/);
  assert.equal(saves.snapshot().generations[0].raw, '合成🌙');
  assert.equal(saves.snapshot().messages.length, 1);
});

test('chat UI cannot start a real Layla completion', async () => {
  const saves = new Saves(new MemoryStorage());
  const engine = new Generate({ connection: () => 'layla-bridge', stream: () => { throw new Error('not called'); } }, saves);
  await assert.rejects(new ChatGeneration(engine, saves).runMock({ roomId: 'room', branchId: 'root' }), /未接続/);
});

test('a long mock stream preserves all raw text without leaking it across repeated room changes', async () => {
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  const scope = { roomId: 'room', branchId: 'root' };
  const other = { roomId: 'other-room', branchId: 'other-root' };
  const expected = '灯🌙\n'.repeat(2000);
  const provider = new MockLlm(async (_messages, emit) => {
    for (let chunk = 0; chunk < 2000; chunk++) {
      emit({ type: 'content', delta: '灯🌙\n' });
      if (chunk % 200 === 0) {
        await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(service.live(other), null);
        assert.equal(service.live(scope).raw.length, (chunk + 1) * '灯🌙\n'.length);
      }
    }
    return { content: expected, terminal: 'confirmed' };
  });
  const service = new ChatGeneration(new Generate(provider, saves), saves);
  await service.runMock(scope);
  assert.equal(saves.snapshot().generations[0].raw, expected);
  assert.equal(saves.snapshot().messages.length, 1);
});

test('session confirmation is revocable and never persisted with room generation options', async () => {
  const disk = new MemoryStorage();
  const saves = new Saves(disk);
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  await saves.flush();
  let connected = true;
  const build = store => new ChatGeneration(new Generate({ connection: () => connected ? 'layla-bridge' : 'unavailable' }, store), store);
  const scope = { roomId: 'room', branchId: 'root' };
  const chat = build(saves);
  chat.authorize(true);
  assert.equal(chat.authorized, true);
  chat.authorize(false);
  assert.equal(chat.authorized, false);
  chat.authorize(true);
  connected = false;
  assert.equal(chat.authorized, false);
  connected = true;
  assert.equal(chat.authorized, false);
  chat.authorize(true);
  chat.setMode(scope, 'name');
  chat.setContextLength(16384);
  chat.setQuality(scope, { ...chat.quality(scope), preset: 'fast' });
  chat.setAutoAccept(scope, true);
  await chat.saveOptions(scope);
  const restarted = new Saves(disk);
  await restarted.open();
  const restored = build(restarted);
  assert.equal(restored.authorized, false);
  assert.equal(restored.hasPolicy(scope), true);
  assert.equal(restored.autoAccept(scope), true);
  assert.equal(restored.contextLength, 16384);
  assert.equal(restored.mode(scope), 'name');
  assert.equal(restored.mode({ roomId: 'other-room', branchId: 'other-root' }), 'number');
  assert.equal(restored.quality(scope).preset, 'fast');
  assert.throws(() => restored.setContextLength(1));
});

test('shared engine rejects a diagnostic during an active chat and chat while diagnostic is running', async () => {
  const { DiagnosticSession } = await import('../src/application/diagnostic-session.ts');
  const { Chat } = await import('../src/application/chat.ts');
  const { DiagnosticsLog } = await import('../src/diagnostics/log.ts');
  const saves = new Saves(new MemoryStorage());
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  const scope = { roomId: 'room', branchId: 'root' };
  await new Chat(saves).confirm({ ...scope, id: 'turn', text: '一言だけ', mode: 'free', actorId: 'hero' });
  let finish = Promise.withResolvers();
  const engine = new Generate({ connection: () => 'layla-bridge', stream: () => finish.promise }, saves);
  const diagnostics = new DiagnosticSession(saves, engine, new DiagnosticsLog());
  const chat = new ChatGeneration(engine, saves);
  const first = chat.run(scope, true, 'turn');
  await assert.rejects(diagnostics.run('flower', true), /生成中/);
  finish.resolve({ terminal: 'confirmed', content: 'N: 朝。' });
  await first;
  finish = Promise.withResolvers();
  const second = diagnostics.run('rain', true);
  await assert.rejects(chat.run(scope, true, 'turn'), /生成中/);
  finish.resolve({ terminal: 'confirmed', content: '雨が降る。' });
  await second;
  assert.equal(saves.snapshot().generations.length, 2);
});
