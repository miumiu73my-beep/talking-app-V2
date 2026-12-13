import test from 'node:test';
import assert from 'node:assert/strict';
import { OutputParser, parseRoleplay } from '../src/llm/roleplay-output.ts';
import { story } from './domain-fixture.js';

function snapshot() {
  const { snapshot } = story().rooms[0];
  snapshot.cast.push({ ...snapshot.cast[0], characterId: 'second', control: 'ai-main' });
  return snapshot;
}
test('parser accepts split fullwidth codes, emoji, CRLF, continuations and multiple speakers', () => {
  const parser = new OutputParser(snapshot());
  parser.append('Ｃ');
  parser.append('２： おはよう🌊\r');
  assert.deepEqual(parser.view(), { completedLines: 0, segments: 0, partial: 'Ｃ２： おはよう🌊\r' });
  parser.append('\n| 次の行\nA2: 手を振る。\nT2: 良い天気。\nN: 潮の香り\nC1: またね');
  assert.equal(parser.view().segments, 4);
  const result = parser.finish(true);
  assert.deepEqual(result.items.map(item => item.part.kind), ['dialogue', 'action', 'thought', 'narration', 'dialogue']);
  assert.equal(result.items[0].part.text, 'おはよう🌊\n次の行');
  assert.equal(result.items[4].part.speakerId, 'hero');
  assert.equal(result.issues.length, 0);
});

test('parser reports unknown, Markdown, incomplete and malformed lines without recasting them', () => {
  const raw = 'C99: 正体不明\n\`\`\`\nN2: 間違い\nN: <b>そのまま</b>\nC';
  const result = parseRoleplay(snapshot(), raw, false);
  assert.deepEqual(result.items.map(item => item.part.text), ['<b>そのまま</b>']);
  assert.deepEqual(result.issues.map(issue => issue.kind), ['speaker', 'format', 'format', 'incomplete']);
  assert.equal(result.issues.at(-1).text, 'C');
  assert.equal(parseRoleplay(snapshot(), '', true).issues[0].kind, 'format');
});

test('explicit speaker controls block user-only and forbidden codes even with a same-name AI', async () => {
  const { assessRoleplay } = await import('../src/llm/control-validation.ts');
  const scene = snapshot();
  scene.cast.push({ ...scene.cast[0], characterId: 'locked', control: 'forbidden' });
  scene.cast.push({ ...scene.cast[0], characterId: 'support', control: 'ai-sub' });
  assert.equal(assessRoleplay(scene, 'C2: おはよう。\nA4: 波を見る。', true).blocked, false);
  const invalid = assessRoleplay(scene, 'A1: 頷いた。\nC3: 言い終えた。\nN: 海は穏やか。', true);
  assert.equal(invalid.blocked, true);
  assert.deepEqual(invalid.issues.map(item => [item.kind, item.line]), [['control', 1], ['control', 2]]);
});

test('narration warning flags a subject action while allowing normal references and explicitly supplied words', async () => {
  const { assessRoleplay } = await import('../src/llm/control-validation.ts');
  const scene = snapshot();
  scene.cast[0].profile.aliases = 'はな、灯ちゃん';
  const suspicion = assessRoleplay(scene, 'N: 灯ちゃんは手を振った。花が頷いた。', true);
  assert.deepEqual(suspicion.issues.map(item => item.kind), ['suspect', 'suspect']);
  assert.equal(suspicion.blocked, false);
  assert.equal(assessRoleplay(scene, 'A2: 花に話しかける。\nC2: 花、行こう。\nN: 花が頷いた。', true, ['花が頷いた']).warning, false);
});
