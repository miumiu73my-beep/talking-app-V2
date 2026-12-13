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
  await assert.rejects(engine.start(request('blocked')), /disk/);
  assert.equal(sent, 0);
  assert.equal((await disk.load()).data.messages.at(-1).id, 'target');
  assert.equal(saves.snapshot().generations[0].turn.dispatch, 'prepared');
  assert.equal(saves.nativeEndUnknown, false);
});
