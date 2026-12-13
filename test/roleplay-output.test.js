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
