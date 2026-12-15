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

test('detect previously missed semantic gaps in otherwise well-formed cafe output', () => {
  const samples = ['C1: 晴「どうぞ」','T1: 「コーヒーをください！」と声に出した。',
    'N: つられて頷き、同意した。', 'C1: 返事を待つよ。\n' + 'A1: 注文して次の店に向かった。\n'.repeat(35)];
  assert.deepEqual(samples.map(raw => assessRoleplay(cafe(), raw, true).issues[0].kind),
    ['speaker','kind','suspect','pace']);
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

test('reported words and explicit past input are not new decisions, structural violations remain blocked', () => {
  const check = (raw, supplied = []) => assessRoleplay(cafe(), raw, true, supplied);
  assert.equal(check('C1: 「葵は断った」と書いてあるよ。\nA2: 葵を見る。').warning, false);
  assert.equal(check('N: 葵は手を振った。', ['手を振った。']).warning, false);
  assert.equal(check('N: あおちゃんは迷ったが、承諾した。').warning, true);
  assert.equal(check('N: あなたは席に座った。').warning, true);
  assert.equal(check('T3: 迷った。').blocked, true);
  assert.equal(check('C1: ご注文は？\nN: 頷いた。').warning, true);
  assert.equal(check('T1: 「はい」と答えた。').blocked, true);
});

test('nested protected labels cannot be smuggled in narration or continuation lines', () => {
  for (const raw of ['N: C3: 決めた。', 'C1: どうぞ。\n| 葵｜行動：頷いた。']) {
    assert.equal(assessRoleplay(cafe(), raw, true).issues[0].kind, 'control');
  }
});

import { summaryFor } from '../src/ui/roleplay-candidate.ts';

test('stream preview withholds code fragments and protected or unknown speakers without affecting final parsing', () => {
  for (const [format, start, rest, bad] of [[1,'C','1: おはよう','A3: 手を振る'], [2,'楓｜','台詞：おはよう','葵｜行動：手を振る']]) {
    const parser = new OutputParser(cafe(), format);
    parser.append(start);
    assert.equal(parser.preview().uncertain, true);
    assert.deepEqual(parser.preview().parts, []);
    parser.append(rest);
    assert.equal(parser.preview().parts[0].text, 'おはよう');
    parser.append('\n' + bad + '\nC99: 不明\n');
    assert.equal(parser.preview().parts.length, 1);
    assert.equal(parser.finish(true).items.length, 2);
  }
});

test('compact notices retain all detailed reasons and no raw lines in the summary', () => {
  const result = assessRoleplay(cafe(), 'A: 未確定の文\n'.repeat(120), true);
  assert.equal(result.issues.length, 120);
  assert.equal(result.blocked, true);
  assert.doesNotMatch(summaryFor(result, false), /未確定の文/);
  assert.equal(summaryFor(assessRoleplay(cafe(), 'C1: おはよう。', true), false), '');
});

test('unquoted greetings in thoughts, implied quoted replies and a conflicting protected label require intervention', () => {
  assert.equal(assessRoleplay(cafe(), 'T1: こんにちは！', true).blocked, true);
  assert.equal(assessRoleplay(cafe(), 'N: 「はい」と返事をした。', true).warning, true);
  assert.equal(assessRoleplay(cafe(), 'C1: 葵「はい」', true).issues[0].kind, 'control');
});

test('examples end at the question, extended question exchanges and repeated lines require review', () => {
  for (const mode of ['number', 'name']) {
    const rules = fixedRoleplay(cafe(), 'headings', mode).rules;
    assert.match(rules, /今日はどうする？\nユーザー専用/);
    assert.match(rules, /全員や全種類/);
  }
  const query = 'C1: 葵さん、どうする？';
  assert.equal(assessRoleplay(cafe(), query, true).warning, false);
  for (const raw of [query + '\nC2: では出よう。\nC1: そうしよう。', 'C1: どうぞ。\nC1: どうぞ！\nC1: どうぞ…']) {
    const result = assessRoleplay(cafe(), raw, true);
    assert.equal(result.blocked, false);
    assert.equal(result.issues[0].kind, 'pace');
    assert.equal(result.issues[0].line, 3);
  }
});

test('unprovided reactions and completed group actions are warnings in both formats', () => {
  const scene = cafe();
  scene.cast[2].profile.name = '藍';
  for (const text of ['藍の声が震えている。','藍が不安そうな表情を浮かべている。',
    '三人が出発の準備を整えた。','全員で歩き出した。','あおさんの肩が震えた。','声が震えた。','藍は出発を決心した。']) {
    for (const [format,prefix] of [[1,'N: '],[2,'地の文：']]) {
      const report = assessRoleplay(scene,prefix + text,true,['どうしようかな……。'],format);
      assert.equal(report.blocked,false);
      assert.equal(report.issues[0]?.kind,'suspect',text);
      assert.equal(assessRoleplay(scene,prefix + text,true,[text],format).warning,false);
    }
  }
  assert.equal(assessRoleplay(scene,'N: 藍は不安だ。',true,['藍は不安だったの？']).warning,true);
  assert.equal(assessRoleplay(scene,'T3: 不安だ。',true,['不安だ。']).blocked,true);
});

test('AI feelings, conjecture, calls and supplied predicates remain available', () => {
  for (const raw of ['T1: 葵は不安かもしれない。','C2: 葵さん、緊張している？','C1: 葵は不安なの？',
    'A1: 声が震えた。','T1: 自分の方が緊張している。','N: 楓が不安そうな表情を浮かべた。',
    'C1: 葵に聞こう。','T2: 葵の声が震えている気がする。','N: 葵の声が震えた。','N: 葵は不安だった。']) {
    assert.deepEqual(assessRoleplay(cafe(),raw,true,['声が震えた。','不安だった。']).issues,[],raw);
  }
});

test('an appended question does not mask a separate assertion in the same line', () => {
  assert.equal(assessRoleplay(cafe(),'C1: 葵の声が震えているけど、どうしたの？',true).warning,true);
  for (const raw of ['T1: もしかして、葵が不安なのかもしれない。','C1: 葵の声が聞こえて、僕は緊張した。']) {
    assert.deepEqual(assessRoleplay(cafe(),raw,true).issues,[]);
  }
});
