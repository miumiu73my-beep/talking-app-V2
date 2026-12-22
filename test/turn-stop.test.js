import test from 'node:test';
import assert from 'node:assert/strict';
import { TurnStop, replyTarget } from '../src/llm/turn-stop.ts';
import { initialQuality } from '../src/llm/quality-preset.ts';
import { comparisonScenarios } from '../src/diagnostics/comparison-scenarios.ts';
import { comparisonRoom } from '../src/application/comparison-room.ts';
import { ChatGeneration } from '../src/application/chat-generation.ts';
import { Generate } from '../src/application/generate.ts';
import { Chat } from '../src/application/chat.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { decodeBackup, exportBackup } from '../src/core/domain/backup.ts';

const scene = comparisonScenarios(2)[0];
const { snapshot } = scene;
const question = '凪「藍さん、どちらにしますか？」';
const late = '\n藍「私が決めます」';
const cut = (text, target = 300, direct = false) => new TurnStop(snapshot, target, direct).scan(text, true);

test('split at every UTF-16 boundary, direct decisions, instructions and explicit user-only dialogue', () => {
  for (const [keep, suffix, reason] of [
    [question, late, 'wait'], ['凪「そうですね。藍さん、見えますか？」', late, 'wait'], ['凪「藍さん、選んでください」', '\n海斗「はい」', 'wait'],
    ['凪は藍の合図を待った。', '海斗は走った。', 'wait'],
    ['凪「🌸『地図』です」', '\r\n  藍「', 'user-line'], ['', '藍「はい」', 'user-line'],
    ['凪「はい」', '藍「いいえ」', 'user-line'],
  ]) {
    const raw = keep + suffix;
    for (let i = 0; i <= raw.length; i++) {
      const scanner = new TurnStop(snapshot, 300);
      scanner.scan(raw.slice(0, i));
      assert.deepEqual(scanner.scan(raw, true), { end: keep.length, reason }, raw);
    }
  }
  assert.equal(cut('凪「どうしますか？」', null, true).reason, 'wait');
});

test('AI dialogue, rhetorical questions, name calls, narrative, quoted names and ambiguous aliases remain available', () => {
  for (const text of ['凪「そうですね。海斗、どうしますか？」\n海斗「はい」', '凪「藍さん、まさか私が決めるわけがないでしょう？」',
    '凪「藍さん！」', '凪「藍さん？」', '凪「霧でしょうか？」', '凪「藍さんの地図を見ましたか？」',
    '凪は藍に会った。藍の返事を待たずに進む。', '凪「本の「藍」を読んだ」', '凪「藍さん、こんにちは」']) {
    assert.equal(cut(text, 300, true), null, text);
  }
  const copy = structuredClone(snapshot);
  copy.cast[2].profile.aliases = 'あい、凪';
  assert.equal(new TurnStop(copy, 300).scan('凪「はい」'), null);
  assert.equal(new TurnStop(copy, 300).scan('あい「はい」').reason, 'user-line');
});

test('soft limits respect complete quotes, short replies, pace, explicit length and long requests', () => {
  assert.equal(cut('凪「はい」'), null);
  assert.equal(cut('あ'.repeat(710)), null);
  assert.equal(cut('（' + 'あ'.repeat(310) + '。まだ続く）'), null);
  const prose = '凪「' + '🌊'.repeat(295) + '。最後まで」';
  assert.equal(cut(prose + late).end, prose.length);
  const first = '風'.repeat(211) + '。';
  assert.equal(cut(first + '凪「' + '霧'.repeat(350)).end, first.length);
  const settings = initialQuality(snapshot.scenario);
  assert.equal(replyTarget(snapshot, settings, []), 300);
  const custom = { ...settings, preset: 'custom', custom: { ...settings.custom, length: '長め' } };
  assert.equal(replyTarget(snapshot, custom, []), null);
  assert.equal(replyTarget(snapshot, { ...settings, preset: 'quality' }, []), null);
  assert.equal(replyTarget(comparisonScenarios(1)[0].snapshot, settings, []), 350);
  const inputs = [{ message: { composition: { mode: 'direction' }, display: [{ text: '８００文字で描写して' }] } }];
  assert.equal(replyTarget(snapshot, settings, inputs), null);
  assert.equal(cut(question, null).reason, 'wait');
});

async function setup(stream) {
  const room = comparisonRoom(scene, 'natural');
  const scope = { roomId: room.roomId, branchId: room.branchId };
  const disk = new MemoryStorage();
  const saves = new Saves(disk);
  await saves.open();
  saves.edit(data => Object.assign(data, room.data));
  await saves.flush();
  const engine = new Generate({ connection: () => 'layla-bridge', stream }, saves);
  const chat = new ChatGeneration(engine, saves, { defaultMode: 'natural' });
  const input = room.inputs[0];
  await new Chat(saves).confirm({ ...scope, id: 'user', mode: input.mode, actorId: input.actorId, text: input.body });
  return { chat, engine, disk, saves, scope, run: (id, ms) => chat.run(scope, true, 'user', id, ms) };
}

test('automatic stop drains late content once, keeps raw separate from adoption, retry and backup', async () => {
  const requests = [];
  let count = 0;
  const { chat, engine, disk, scope, run } = await setup(async (messages, receive, signal) => {
    requests.push(messages);
    for (const delta of ['凪「藍', 'さん、どちらにしますか？」\n', late.slice(1)]) {
      receive({ type: 'content', delta, requestStop: () => { count++; return true; } });
    }
    assert.equal(signal.aborted, false);
    assert.equal(engine.running, true);
    assert.equal(chat.live(scope).preview.parts.length, 1);
    return { terminal: 'confirmed', sdkFinish: 'stop', content: question + late };
  });
  const first = await run();
  const row = await run(first.id);
  assert.equal(count, 2);
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(row.state, 'completed');
  assert.equal(row.stop.reason, 'wait');
  assert.ok(row.stop.requestedAt && row.stop.sdkEndAt >= row.stop.requestedAt);
  assert.equal(row.stop.response, 'end');
  assert.equal(row.stop.afterRequest, late.slice(1));
  assert.equal(row.stop.omitted, late);
  assert.equal(row.raw, question + late);
  assert.equal(row.stop.kept, question);
  assert.equal(chat.review(scope, row.id).blocked, false);
  await assert.rejects(chat.accept(scope, row.id, row.raw));
  await chat.accept(scope, row.id);
  const { data } = await disk.load();
  const { dataset } = await decodeBackup(await exportBackup(data, new Date().toISOString()));
  assert.deepEqual(dataset.generations[1].stop, row.stop);
  assert.equal(dataset.messages.at(-1).sent.content, question);
  assert.equal(dataset.generations[1].turn.acceptedChars, Array.from(question).length);
});

test('final-only trimming, unsupported cancellation and first-line violation are not fabricated SDK stops', async () => {
  for (const raw of [question + late, '藍「代筆」', '凪「はい」']) {
    const { run } = await setup(async () => ({ content: raw, terminal: 'confirmed' }));
    const row = await run();
    assert.equal(row.stop.requestedAt, null);
    assert.equal(row.stop.afterRequest, '');
    assert.equal(row.stop.response, 'not-requested');
    assert.equal(row.state, raw.startsWith('藍') ? 'failed' : 'completed');
    assert.equal(row.stop.kept, raw.startsWith('藍') ? '' : raw.split('\n')[0]);
  }
});

test('manual interruption, timeout and unconfirmed end override auto-stop and prevent another dispatch', async () => {
  for (const mode of ['manual', 'timeout', 'unknown', 'error']) {
    const { run, engine, saves, scope, chat } = await setup(async (_, receive) => {
      receive({ type: 'content', delta: question, requestStop: () => true });
      if (mode === 'manual') queueMicrotask(() => engine.stop());
      if (mode === 'error') throw new Error('bridge');
      if (mode === 'unknown') return { terminal: 'unknown', content: question };
      return new Promise(() => {});
    });
    const row = await run(undefined, 15);
    assert.equal(row.state, mode === 'manual' ? 'stopped' : 'failed');
    assert.equal(row.stop.reason, mode === 'unknown' ? 'error' : mode);
    assert.equal(row.stop.sdkEndAt, null);
    assert.equal(row.stop.response, 'unconfirmed');
    assert.equal(saves.nativeEndUnknown, true);
    await assert.rejects(run(row.id));
    await assert.rejects(chat.accept(scope, row.id));
  }
});

test('failed request, SDK error and shorter terminal snapshot retain observed content without inventing a stop', async () => {
  for (const mode of ['no-request', 'sdk-error', 'short-snapshot']) {
    const { run } = await setup(async (_, receive) => {
      receive({ type: 'content', delta: question, requestStop() {
        if (mode === 'no-request') throw new Error('unavailable');
        return true;
      } });
      receive({ type: 'content', delta: late });
      if (mode === 'sdk-error') {
        receive({ type: 'sdk-error' });
        throw new Error('SDK');
      }
      return { terminal: 'confirmed', sdkFinish: 'stop', content: question };
    });
    const row = await run();
    assert.equal(row.raw, question + late);
    assert.equal(row.stop.kept, question);
    assert.equal(row.stop.response, mode === 'sdk-error' ? 'error' : mode === 'no-request' ? 'not-requested' : 'end');
    assert.equal(row.stop.afterRequest, mode === 'no-request' ? '' : late);
    assert.equal(row.state, mode === 'sdk-error' ? 'failed' : 'completed');
  }
});
