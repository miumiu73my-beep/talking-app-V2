import test from 'node:test';
import assert from 'node:assert/strict';
import { Generate } from '../src/application/generate.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { MockLlm } from '../src/adapters/mock-llm.ts';
import { LaylaLlm } from '../src/adapters/layla-llm.ts';
import { assembleRequest } from '../src/llm/request.ts';
import { now, story } from './domain-fixture.js';

const prompt = {
  fixed: [{ role: 'system', content: '固定。\n人物' }],
  confirmed: [story().messages[0].sent],
  variable: [{ role: 'system', content: '最新ロア' }],
  input: { role: 'user', content: '続き🌙' },
};
const input = (id = 'candidate') => ({ id, roomId: 'room', branchId: 'root', prompt, localConfirmed: true, timeoutMs: 1000 });

async function setup() {
  const store = new MemoryStorage();
  const saves = new Saves(store);
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  await saves.flush();
  return { store, saves };
}

test('streams with stable ordered history, durably reserves generation, and keeps result a candidate', async () => {
  const { saves, store } = await setup();
  const reports = [];
  let ticks = 0;
  const useCase = new Generate(new MockLlm(async (messages, emit) => {
    assert.deepEqual(messages, assembleRequest(prompt));
    assert.equal((await store.load()).data.generations[0].nativeEnd, 'unknown');
    emit({ type: 'inference' });
    emit({ type: 'content', delta: '結果' });
    emit({ type: 'content', delta: '🦋' });
    assert.equal(useCase.activeText, '結果🦋');
    return { content: '結果🦋', terminal: 'confirmed' };
  }), saves, { date: () => now, clock: () => ++ticks, report: value => reports.push(value) });
  assert.equal((await useCase.start(input())).state, 'completed');
  const data = (await store.load()).data;
  assert.equal(data.generations[0].raw, '結果🦋');
  assert.deepEqual(data.messages, story().messages);
  assert.deepEqual(reports[0].timing, { sentAt: 1, firstEventAt: 2, firstTextAt: 3, endedAt: 4 });
});

test('stopping blocks concurrent requests and restores, ignores late chunks, and requires host restart', async () => {
  const { saves, store } = await setup();
  const started = Promise.withResolvers();
  let emit, finish, signal;
  const adapter = new MockLlm((_messages, receive, stopSignal) => {
    emit = receive;
    signal = stopSignal;
    receive({ type: 'content', delta: '途中' });
    started.resolve();
    return new Promise(resolve => { finish = resolve; });
  });
  const useCase = new Generate(adapter, saves, { date: () => now });
  const current = useCase.start(input());
  await started.promise;
  await assert.rejects(new Generate(adapter, saves).start(input('race')), /Native inference|busy/);
  await assert.rejects(useCase.start(input('race')), /already active/);
  await assert.rejects(saves.restore(story(), saves.revision, 'restore', now), /stale/);
  useCase.stop();
  assert.equal(signal.aborted, true);
  const stopped = await current;
  assert.equal(stopped.nativeEnd, 'unknown');
  assert.equal(stopped.state, 'stopped');
  emit({ type: 'content', delta: '遅延' });
  finish({ content: '遅延', terminal: 'confirmed' });
  await assert.rejects(useCase.start(input('next')), /unconfirmed/);
  const restartedSaves = new Saves(store);
  await restartedSaves.open();
  const restarted = new Generate(adapter, restartedSaves, { date: () => now });
  await assert.rejects(restarted.start(input('next')), /unconfirmed/);
  await restarted.hostRestarted();
  assert.equal((await store.load()).data.generations[0].raw, '途中');
  assert.equal((await store.load()).data.generations[0].nativeEnd, 'host-restarted');
});

test('timeout and stream failure preserve partial response and confirmed history', async () => {
  for (const reject of [false, true]) {
    const { saves, store } = await setup();
    const useCase = new Generate(new MockLlm(async (_messages, receive) => {
      receive({ type: 'content', delta: '途中' });
      if (reject) throw new Error('private content must not appear in the persisted error');
      return new Promise(() => {});
    }), saves, { date: () => now });
    const candidate = await useCase.start({ ...input(), timeoutMs: 5 });
    assert.equal(candidate.error, reject ? 'generation-error' : 'timeout');
    assert.equal(candidate.raw, '途中');
    assert.equal(candidate.nativeEnd, 'unknown');
    assert.deepEqual((await store.load()).data.messages, story().messages);
  }
});

test('disconnected browser never writes or calls generation', async () => {
  const { saves, store } = await setup();
  const useCase = new Generate(new LaylaLlm(), saves);
  assert.equal(useCase.connection, 'unavailable');
  await assert.rejects(useCase.start(input()), /unavailable/);
  assert.equal((await store.load()).revision, 1);
});

test('a preflight storage failure prevents sending and keeps the candidate in memory', async () => {
  const { store } = await setup();
  const saves = new Saves({ load: () => store.load(), commit: async () => { throw new Error('disk'); } });
  await saves.open();
  let sent = false;
  const useCase = new Generate(new MockLlm(async () => { sent = true; throw new Error('sent'); }), saves);
  await assert.rejects(useCase.start(input()), /disk/);
  assert.equal(sent, false);
  assert.equal(saves.snapshot().generations[0].state, 'streaming');
  assert.deepEqual((await store.load()).data.messages, story().messages);
});
