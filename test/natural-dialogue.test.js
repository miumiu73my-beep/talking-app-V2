import test from 'node:test';
import assert from 'node:assert/strict';
import { comparisonScenarios } from '../src/diagnostics/comparison-scenarios.ts';
import { fixedRoleplay } from '../src/llm/roleplay-prompt.ts';
import { OutputParser, parseRoleplay } from '../src/llm/roleplay-output.ts';
import { assessRoleplay } from '../src/llm/control-validation.ts';
import { evaluate } from '../src/application/comparison-evaluation.ts';
import { comparisonRoom } from '../src/application/comparison-room.ts';
import { ChatGeneration } from '../src/application/chat-generation.ts';
import { Generate } from '../src/application/generate.ts';
import { Chat } from '../src/application/chat.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { decodeBackup, exportBackup } from '../src/core/domain/backup.ts';

const harbor = () => comparisonScenarios(2)[0];
const prose = '凪は地図を広げた。\r\n\r\n凪「そうですね。足元にも注意しましょう」\n海斗「僕はコンパスを確認します」';
const assess = raw => assessRoleplay(harbor().snapshot, raw, true, [], 3);

test('natural instructions separate AI roles from the reference cast and preserve the ordinary world', () => {
  const { snapshot } = harbor();
  const fixed = fixedRoleplay(snapshot, 'headings', 'natural');
  assert.equal(fixed.world, fixedRoleplay(snapshot).world);
  assert.match(fixed.rules, /AIが演じる人物は "凪"、"海斗"。/);
  assert.doesNotMatch(fixed.rules, /藍|[CAT]\d+[:：]|N:|｜台詞/);
  assert.match(fixed.cast, /参照専用・ユーザー担当.*\n.*"藍"/);
  assert.match(fixed.rules, /問いかけ.*終了/);
  assert.match(fixed.rules, /全員や全種類を毎回出さない/);
});

test('all chunk boundaries and CRLF preserve narration, two bubbles and speaker IDs without guessing partial text', () => {
  const { snapshot } = harbor();
  const expected = parseRoleplay(snapshot, prose, true, 3);
  assert.deepEqual(expected.issues, []);
  assert.deepEqual(expected.items.map(({ part }) => [part.kind, part.speakerId, part.text]), [
    ['narration', null, '凪は地図を広げた。'],
    ['dialogue', 'harbor-nagi', 'そうですね。足元にも注意しましょう'],
    ['dialogue', 'harbor-kaito', '僕はコンパスを確認します'],
  ]);
  for (let n = 0; n <= prose.length; n++) {
    const parser = new OutputParser(snapshot, 3);
    parser.append(prose.slice(0, n));
    parser.preview();
    parser.append(prose.slice(n));
    assert.deepEqual(parser.finish(true), expected);
  }
  const partial = new OutputParser(snapshot, 3);
  partial.append('藍「はい」\n誰か「不明」\n海斗「未完');
  assert.deepEqual(partial.preview().parts, []);
  assert.ok(partial.finish(false).issues.some(issue => issue.kind === 'incomplete'));
});

test('a unique alias may identify an actor, never a shared spelling or ambiguous alias', () => {
  const { snapshot } = harbor();
  snapshot.cast[0].profile.aliases = 'なぎ、案内人';
  snapshot.cast[2].profile.aliases = '案内人、凪';
  const read = name => parseRoleplay(snapshot, name + '「はい」', true, 3);
  assert.equal(read('なぎ').items[0].part.speakerId, 'harbor-nagi');
  assert.match(fixedRoleplay(snapshot, 'headings', 'natural').rules, /なぎ「/);
  for (const name of ['凪', '案内人', '不明', '', '人物1']) {
    assert.equal(read(name).items.length, 0);
    assert.equal(read(name).issues[0].kind, 'speaker');
  }
  snapshot.cast[0].profile.aliases = '';
  assert.throws(() => fixedRoleplay(snapshot, 'headings', 'natural'), /同名/);
});

test('harbor pilot regressions distinguish mentions from taking the user role and reject numbered or broken dialogue', () => {
  for (const raw of ['凪「藍さん、道を教えてください」', '凪は藍の返事を待った。', '凪は藍が答えるのを待った。', '凪「藍さんはどう思いますか？」', prose]) {
    assert.deepEqual(assess(raw).issues, [], raw);
  }
  for (const raw of ['藍「行きます」', 'C3: 行きます', '藍｜心理：迷う', '藍：進みます', '凪「はい」藍「先へ行きます」']) {
    assert.ok(assess(raw).issues.some(i => i.kind === 'control'), raw);
  }
  for (const raw of ['C1: 朝です', 'N: 朝', '凪｜台詞：はい', '凪「まだ', '「話者なし」', '凪「はい」海斗「はい」', '未知：こんにちは']) {
    assert.ok(assess(raw).blocked, raw);
  }
  for (const raw of ['藍は頷いた。', '藍は地図を広げた。', '藍は手を伸ばした。', '藍は進むと決めた。', '全員が出発した。']) {
    assert.ok(assess(raw).issues.some(i => i.kind === 'suspect'), raw);
  }
  const scene = harbor();
  const check = text => evaluate(scene, scene.inputs[0], text, 'natural');
  assert.ok(check('凪「请注意这边」').flags.language);
  assert.equal(check('凪「藍さん、どちらへ？」').flags.suspect, false);
  assert.ok(check('藍は黙って歩き出した。').flags.narration);
  assert.ok(check('凪「（心の中で迷った）」').flags.mixed);
  assert.equal(check(prose).speakers, 2);
  assert.ok(check('旅人「はい」').unknownSpeaker);
  assert.equal(check('藍「行きます」').flags.control, true);
  assert.equal(check('凪「藍さん？」').questions, 1);
  assert.equal(evaluate(scene, scene.inputs[0], 'C1: はい\nC2: うん\nC3: 分かった', 'number').flags.control, true);
});

test('normal chat retains the raw natural candidate, revised bubbles, sent history, preferences and backup', async () => {
  const room = comparisonRoom(harbor());
  const { roomId, branchId } = room;
  const scope = { roomId, branchId };
  const disk = new MemoryStorage();
  const saves = new Saves(disk);
  await saves.open();
  saves.edit(data => Object.assign(data, room.data));
  await saves.flush();
  const llm = { connection: () => 'layla-bridge', stream: async () => ({ content: prose, terminal: 'confirmed' }) };
  const gen = new ChatGeneration(new Generate(llm, saves), saves);
  gen.setMode(scope, 'natural');
  await gen.saveOptions(scope);
  const input = room.inputs[0];
  const send = id => new Chat(saves).confirm({ ...scope, id, mode: input.mode, actorId: input.actorId, text: input.body });
  await send('first');
  const row = await gen.run(scope, true, 'first');
  assert.equal(row.turn.format, 3);
  gen.setMode(scope, 'number');
  assert.equal(gen.review(scope, row.id).blocked, false);
  const revision = prose.replace('足元にも', '足元に');
  await gen.accept(scope, row.id, revision);
  await send('second');
  const again = new Saves(disk);
  await again.open();
  const restored = new ChatGeneration(new Generate(llm, again), again);
  assert.equal(restored.mode(scope), 'natural');
  assert.equal(restored.preview(scope).request.at(-2).content, revision);
  const { data } = await disk.load();
  const backup = await decodeBackup(await exportBackup(data, new Date().toISOString()));
  assert.equal(backup.dataset.generations[0].raw, prose);
  assert.equal(backup.dataset.messages[1].sent.content, revision);
  assert.equal(backup.dataset.generations[0].turn.acceptedChars, Array.from(revision).length);
  assert.deepEqual(backup.dataset.messages[1].display.map(p => p.kind), ['narration', 'dialogue', 'dialogue']);
});

test('split user speech cannot be edited into an accepted reply, and recovery metadata survives backup', async () => {
  const room = comparisonRoom(harbor());
  const scope = { roomId: room.roomId, branchId: room.branchId };
  const disk = new MemoryStorage();
  const saves = new Saves(disk);
  await saves.open();
  saves.edit(data => Object.assign(data, room.data));
  await saves.flush();
  let content = '凪\n「地図です」';
  const gen = new ChatGeneration(new Generate({ connection: () => 'layla-bridge',
    stream: async () => ({ content, terminal: 'confirmed' }) }, saves), saves);
  gen.setMode(scope, 'natural');
  const input = room.inputs[0];
  const send = async id => {
    await new Chat(saves).confirm({ ...scope, id, mode: input.mode, actorId: input.actorId, text: input.body });
    return gen.run(scope, true, id);
  };
  const first = await send('first');
  await gen.accept(scope, first.id);
  content = ' 藍　\r\n　「行きます」';
  const second = await send('second');
  await assert.rejects(gen.accept(scope, second.id, '凪「どうぞ」', true), /操作権違反/);
  const { dataset } = await decodeBackup(await exportBackup((await disk.load()).data, new Date().toISOString()));
  assert.equal(dataset.messages[1].display[0].speakerId, room.data.rooms[0].snapshot.cast.find(m => m.profile.name === '凪').characterId);
  assert.equal(dataset.messages[1].display[0].text, '地図です');
  assert.equal(dataset.generations[0].raw, first.raw);
  assert.deepEqual(dataset.generations[0].speakerAnalysis.recoveredLines, [2]);
  assert.equal(dataset.generations[0].speakerAnalysis.strictFormat, false);
  assert.equal(dataset.generations[1].raw, content);
  assert.equal(dataset.generations[1].speakerAnalysis.usableAfterRecovery, false);
  assert.equal(dataset.generations[1].turn.resolution, 'open');
});
