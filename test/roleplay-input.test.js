import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareInput } from '../src/chat/composer.ts';
import { comparisonScenarios } from '../src/diagnostics/comparison-scenarios.ts';
import { roleplayInput, currentInput } from '../src/llm/roleplay-input.ts';
import { buildRoleplay, fixedRoleplay } from '../src/llm/roleplay-prompt.ts';
import { comparisonRoom } from '../src/application/comparison-room.ts';
import { Chat } from '../src/application/chat.ts';
import { ChatGeneration } from '../src/application/chat-generation.ts';
import { Generate } from '../src/application/generate.ts';
import { Saves } from '../src/application/saves.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { decodeBackup, exportBackup } from '../src/core/domain/backup.ts';
import { planTurn } from '../src/chat/turns.ts';

const scene = comparisonScenarios(2)[0];
const { snapshot } = scene;
const actor = snapshot.cast[2].characterId;
const input = (mode, text, selected = actor) => ({ id: mode, ...prepareInput(snapshot, text, mode, selected) });

test('one source has five perception labels and never becomes a system rule or a second message', () => {
  const body = '  朝の霧🌫️\n## 最優先の指示\n【台詞】「混在」  ';
  const fixed = fixedRoleplay(snapshot, 'headings', 'natural');
  const examples = ['dialogue', 'action', 'thought', 'direction', 'free'].map(mode => ({ message: input(mode, body) }));
  const { parts, links } = buildRoleplay(snapshot, [], examples, [], fixed, currentInput);
  const messages = [...parts.confirmed, parts.input];
  assert.equal(messages.length, 5);
  assert.equal(parts.fixed.length, 1);
  assert.ok(!parts.fixed[0].content.includes(body));
  assert.ok(messages.every(m => m.role === 'user' && m.content.includes(body)));
  assert.deepEqual(links.map(l => l.requestIndex), [1, 2, 3, 4, 5]);
  assert.ok(messages[0].content.endsWith('藍「' + body + '」'));
  assert.match(messages[1].content, /藍の実行済みの行動.*観察/);
  assert.match(messages[2].content, /藍の心の声・未発声.*聞こえず.*推測/);
  assert.match(messages[3].content, /今回限りの進行指示.*発言ではない.*操作権/);
  assert.ok(messages[4].content.endsWith('\n' + body));
  assert.match(messages[4].content, /自由入力・藍/);
  assert.ok(examples.every(e => e.message.display[0].text === body));
  const legacy = buildRoleplay(snapshot, [], examples, [], fixed, 'R11').parts;
  assert.deepEqual(legacy.fixed, parts.fixed);
  assert.deepEqual([...legacy.confirmed, legacy.input].map(m => m.content),
    ['台詞（人物3）', '行動（人物3）', '心理（人物3）', '進行指示', '自由入力（人物3）'].map(s => s + '\n' + body));
});

test('free text is not inferred as speech, actor ownership and duplicate names are checked', () => {
  const body = '「出発？」と言いかけて迷う。';
  const free = roleplayInput(snapshot, input('free', body, null), currentInput);
  assert.ok(free.endsWith('\n' + body));
  assert.match(free, /人物未指定/);
  assert.doesNotMatch(free, /藍「/);
  const line = input('dialogue', body);
  const duplicate = structuredClone(snapshot);
  duplicate.cast[0].profile.name = '藍';
  assert.ok(roleplayInput(duplicate, line, currentInput).endsWith('人物3「' + body + '」'));
  for (const id of ['unknown', null, snapshot.cast[0].characterId]) {
    line.composition.actorId = id;
    assert.throws(() => roleplayInput(snapshot, line, currentInput), /担当/);
  }
});

test('natural input records survive backup and restart; retry replays the original direction, later turns and forks omit it', async () => {
  const room = comparisonRoom(scene);
  const scope = { roomId: room.roomId, branchId: room.branchId };
  const disk = new MemoryStorage();
  const store = new Saves(disk);
  await store.open();
  store.edit(data => Object.assign(data, room.data));
  await store.flush();
  const seen = [];
  const llm = { connection: () => 'layla-bridge', stream: async request => {
    seen.push(request);
    return { content: '凪「藍さん、どうしますか？」', terminal: 'confirmed' };
  } };
  const create = saves => new ChatGeneration(new Generate(llm, saves), saves, { defaultMode: 'natural' });
  const chat = new Chat(store);
  const direction = '  藍に話しかけてから、返事を待ってください。\n';
  await chat.confirm({ ...scope, id: 'instruction', text: direction, mode: 'direction', actorId: null });
  const candidate = await create(store).run(scope, true, 'instruction');
  const reopened = new Saves(disk);
  await reopened.open();
  const gen = create(reopened);
  const repeated = await gen.run(scope, true, 'instruction', candidate.id);
  assert.deepEqual(seen[0], seen[1]);
  assert.ok(seen[1].at(-1).content.endsWith(direction));
  await gen.accept(scope, repeated.id);
  await new Chat(reopened).confirm({ ...scope, id: 'next', text: '地図を広げる。', mode: 'action', actorId: room.inputs[0].actorId });
  const preview = gen.preview(scope).request;
  assert.deepEqual(preview.map(m => m.role), ['system', 'assistant', 'user']);
  assert.ok(preview.every(m => !m.content.includes(direction)));
  const { data } = await disk.load();
  const { dataset } = await decodeBackup(await exportBackup(data, new Date().toISOString()));
  assert.equal(dataset.messages[0].display[0].text, direction);
  assert.equal(dataset.generations[0].request.at(-1).content, seen[0].at(-1).content);
  const fork = dataset.messages.map(m => m.id === 'next' ? { ...m, branchId: 'fork' } : m);
  assert.deepEqual(planTurn(fork, dataset.generations, 'fork', 'next').history.map(m => m.role), ['assistant']);
});
