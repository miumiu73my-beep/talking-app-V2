import test from 'node:test';
import assert from 'node:assert/strict';
import { Generate } from '../src/application/generate.ts';
import { Saves } from '../src/application/saves.ts';
import { Chat } from '../src/application/chat.ts';
import { MockLlm } from '../src/adapters/mock-llm.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { exportBackup, decodeBackup } from '../src/core/domain/backup.ts';
import { planTurn } from '../src/chat/turns.ts';
import { story, now } from './domain-fixture.js';

const scope = { roomId: 'room', branchId: 'root' };
async function setup() {
  const disk = new MemoryStorage();
  const saves = new Saves(disk);
  await saves.open();
  saves.edit(data => Object.assign(data, story()));
  await saves.flush();
  const chat = new Chat(saves);
  for (const [id, text] of [['older', '未送信🌱'], ['target', '続けよう']]) await chat.confirm({ ...scope, id, text });
  const context = () => saves.roleplayContext(scope);
  const plan = retry => planTurn(context().messages, context().attempts, scope.branchId, 'target', retry);
  return { disk, saves, plan };
}
const request = (id, retryId) => ({ ...scope, id, localConfirmed: true, timeoutMs: 2500, retryId,
  prompt: { fixed: [], confirmed: [{ role: 'user', content: '別の表現' }, { role: 'user', content: '未送信🌱' }],
    variable: [], input: { role: 'user', content: '続けよう' } },
  links: [{ messageId: 'older', requestIndex: 1 }, { messageId: 'target', requestIndex: 2 }],
});

test('confirmed unsent inputs are explicitly linked, sent verbatim on retry, and never rewritten', async () => {
  const { disk, saves, plan } = await setup();
  assert.deepEqual(plan().inputs.map(input => input.message.id), ['older', 'target']);
  assert.equal(plan().history[0].content, '別の表現');
  const seen = [];
  const engine = new Generate(new MockLlm(async messages => {
    seen.push(messages);
    const current = (await disk.load()).data.generations.at(-1);
    assert.equal(current.turn.dispatch, 'attempted');
    assert.equal(current.nativeEnd, 'unknown');
    return { content: 'N: 霧が晴れた。', terminal: 'confirmed' };
  }), saves);
  await assert.rejects(engine.start({ ...request('skip'), links: [request('skip').links[1]] }), /入力一覧/);
  assert.equal((await engine.start(request('one'))).turn.dispatch, 'responded');
  await assert.rejects(engine.start(request('duplicate')), /登録済み/);
  assert.deepEqual(plan('one').inputs.map(input => input.prior.content), ['未送信🌱', '続けよう']);
  await engine.start(request('two', 'one'));
  assert.deepEqual(seen[0], seen[1]);
  const { data } = await disk.load();
  assert.equal(data.messages.length, 3);
  assert.equal(data.messages.at(-1).sent, null);
  assert.throws(() => saves.edit(draft => { draft.generations[0].request[2].content = '変更'; }), /immutable/);
  assert.deepEqual((await decodeBackup(await exportBackup(data, now))).dataset.generations, data.generations);
});

test('failure to reserve a request prevents a bridge call and preserves the durable input', async () => {
  const { disk } = await setup();
  const saves = new Saves({ load: () => disk.load(), commit: async () => { throw new Error('disk'); } });
  await saves.open();
  let sent = 0;
  const engine = new Generate(new MockLlm(async () => { sent++; throw new Error('called'); }), saves);
  await assert.rejects(engine.start(request('blocked')), /送信前/);
  assert.equal(sent, 0);
  assert.equal((await disk.load()).data.messages.at(-1).id, 'target');
  assert.equal(saves.snapshot().generations[0].turn.dispatch, 'prepared');
  assert.equal(saves.nativeEndUnknown, false);
});

test('roleplay builds, streams and persists without dataset clones or chunk writes and records numeric metrics', async () => {
  const { saves, disk } = await setup();
  const { ChatGeneration } = await import('../src/application/chat-generation.ts');
  const { createMetrics } = await import('../src/application/diagnostic-metrics.ts');
  const start = saves.revision;
  const before = saves.snapshot;
  const output = 'N: 港の灯り🌱\n'.repeat(1000);
  const { log, report } = createMetrics();
  const provider = { connection: () => 'layla-bridge', async stream(_request, emit) {
    const readyRevision = saves.revision;
    assert.equal(readyRevision, start + 2);
    for (const value of output) {
      emit({ type: 'content', delta: value });
    }
    assert.equal(saves.revision, readyRevision);
    assert.equal(engine.live(scope.roomId, scope.branchId).structured, 1000);
    return { content: output, terminal: 'confirmed' };
  }};
  const engine = new Generate(provider, saves, { report });
  const chat = new ChatGeneration(engine, saves);
  saves.snapshot = () => { throw new Error('dataset cloning is unnecessary for a generation'); };
  const result = await chat.run(scope, true, 'target');
  await assert.rejects(chat.accept(scope, result.id), /警告/);
  await chat.accept(scope, result.id, undefined, true);
  saves.snapshot = before;
  assert.equal(saves.revision, start + 4);
  assert.equal((await disk.load()).data.generations[0].raw, output);
  const metric = JSON.parse(log.export('json')).rows[0];
  assert.ok(metric.promptBuildMs >= 0);
  assert.ok(metric.parserMs >= 0);
  assert.ok(metric.requestBytes > 0);
  assert.equal(metric.renderUpdates, 0);
  assert.equal(metric.variant, "number");
  assert.equal(metric.clean, false);
  assert.doesNotMatch(log.export('txt'), /港の灯り|未送信🌱/);
});

test('a failed attempt marker never calls the bridge, and storage retry retains the no-send outcome', async () => {
  const { disk } = await setup();
  let fail = true;
  const saves = new Saves({ load: rev => disk.load(rev), commit: async batch => {
    if (fail && batch.changes.some(change => change.record?.turn?.dispatch === 'attempted')) throw new Error('disk');
    return disk.commit(batch);
  }});
  await saves.open();
  let sends = 0;
  const engine = new Generate(new MockLlm(async () => { sends++; throw new Error('called'); }), saves);
  await assert.rejects(engine.start(request('attempt-failure')), /送信前/);
  assert.equal(sends, 0);
  assert.equal(saves.snapshot().generations[0].nativeEnd, 'not-started');
  assert.equal(saves.state, 'failed');
  fail = false;
  await saves.flush();
  assert.equal((await disk.load()).data.generations[0].error, 'before-send-save');
  assert.equal(saves.nativeEndUnknown, false);
});
