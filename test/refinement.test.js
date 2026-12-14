import test from 'node:test';
import assert from 'node:assert/strict';
import { assessRoleplay } from '../src/llm/control-validation.ts';
import { story } from './domain-fixture.js';

function cafe() {
  const scene = story().rooms[0].snapshot;
  scene.cast = ['楓', '晴', '葵', '店長'].map((name, i) => ({
    ...scene.cast[0], characterId: 'person-' + i, profile: { ...scene.cast[0].profile, name, aliases: i === 2 ? 'あお' : '' },
    control: ['ai-main', 'ai-sub', 'user-only', 'forbidden'][i],
  }));
  return scene;
}

test('completed generation may still have invalid lines, missing numbers, unknown speakers or protected roles', () => {
  const raw = 'C: おはよう\nA: 手を振る\nT: 晴れかな\n楓：こんにちは\nC8: 誰？\nA3: 微笑んだ\nC4: いらっしゃい';
  const result = assessRoleplay(cafe(), raw, true);
  assert.equal(result.blocked, true);
  assert.deepEqual(result.issues.map(x => x.kind), ['format','format','format','format','speaker','control','control']);
  assert.deepEqual(result.issues.slice(0,4).map(x => x.text), raw.split('\n').slice(0,4));
  assert.deepEqual(assessRoleplay(cafe(), 'C', false).issues.map(x => x.kind), ['incomplete']);
});

test('a call, a second AI and a supplied action are distinct from invented narration', () => {
  const result = assessRoleplay(cafe(), 'C1: 葵さん、何にする？\nC2: 僕も迷うな。\nN: 葵は席に座った。', true, ['葵は席に座った。']);
  assert.deepEqual(result.items.map(x => x.part.speakerId), ['person-0','person-1',null]);
  assert.deepEqual(result.issues, []);
  assert.equal(assessRoleplay(cafe(), 'N: あおは頷いた。', true).warning, true);
});

test('reproduce semantic gaps in otherwise well-formed cafe output', () => {
  for (const raw of ['C1: 晴「どうぞ」','T1: 「コーヒーをください！」と声に出した。',
    'N: つられて頷き、同意した。', 'C1: 返事を待つよ。\n' + 'A1: 注文して次の店に向かった。\n'.repeat(35)]) {
    assert.deepEqual(assessRoleplay(cafe(), raw, true).issues, []);
  }
});

import { fixedRoleplay } from '../src/llm/roleplay-prompt.ts';
import { OutputParser } from '../src/llm/roleplay-output.ts';

test('examples follow non-contiguous AI codes, avoid protected names and retain the baseline', () => {
  const scene = cafe();
  scene.cast.reverse();
  const rules = fixedRoleplay(scene).rules;
  assert.match(rules, /C3: .*\nA3: .*\nC4:/);
  assert.doesNotMatch(rules, /[CAT][12]:/);
  assert.match(rules, /人物2 "葵" ユーザー専用/);
  assert.equal(rules, fixedRoleplay(scene).rules);
  assert.doesNotMatch(fixedRoleplay(scene, 'headings', 'baseline').rules, /書式例/);
  assert.match(fixedRoleplay(scene, 'headings', 'name').rules, /晴｜台詞：.*\n晴｜行動：.*\n楓｜台詞：/);
});

test('format 2 handles chunk splits and rejects ambiguous names and aliases', () => {
  const scene = cafe();
  const parser = new OutputParser(scene, 2);
  parser.append('楓｜台');
  parser.append('詞：どうぞ。\n晴｜心理：いい香り。\n地の文：朝。');
  assert.deepEqual(parser.finish(true).items.map(i => i.part.speakerId), ['person-0','person-1',null]);
  scene.cast[2].profile.aliases = '晴';
  scene.cast[3].profile.name = '楓';
  const result = assessRoleplay(scene, '晴｜台詞：a\n楓｜行動：b\n人物1｜台詞：c\n葵｜心理：d', true, [], 2);
  assert.deepEqual(result.issues.map(x => x.kind), ['speaker','speaker','control']);
  assert.equal(result.items[0].part.speakerId, 'person-0');
  assert.equal(assessRoleplay(scene, '晴｜台詞：a', true).blocked, true);
});
