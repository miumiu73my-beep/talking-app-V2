import test from 'node:test';
import assert from 'node:assert/strict';
import { comparisonScenarios } from '../src/diagnostics/comparison-scenarios.ts';
import { OutputParser } from '../src/llm/roleplay-output.ts';
import { assessRoleplay, speakerAnalysis } from '../src/llm/control-validation.ts';
import { reevaluateHarbor } from '../src/application/comparison-reevaluation.ts';
import { fixedRoleplay } from '../src/llm/roleplay-prompt.ts';
import { revisedPrompt, concisePrompt } from '../src/llm/natural-dialogue.ts';

const harbor = () => comparisonScenarios(2)[0];
const read = (raw, snapshot = harbor().snapshot) => assessRoleplay(snapshot, raw, true, [], 3);

test('A-2-4.2 only revises short roleplay rules, preserving dynamic names and instructions', () => {
  for (const { snapshot } of comparisonScenarios(2)) {
    const old = fixedRoleplay(snapshot, 'headings', 'natural', concisePrompt);
    const next = fixedRoleplay(snapshot, 'headings', 'natural', revisedPrompt);
    assert.deepEqual({ ...old, rules: next.rules }, next);
    assert.ok(next.rules.length < old.rules.length + 50);
    assert.match(next.rules, /人物名「台詞」.*同じ行/);
    assert.match(next.rules, /自然な日本語/);
    assert.match(next.rules, /不要な外国語/);
    assert.match(next.rules, /必要なときだけ/);
    assert.match(next.rules, /進行指示に従い.*返答や判断.*その場で応答を終え/);
    assert.doesNotMatch(next.rules, /最低|全員が|[0-9]字以上/);
    for (const actor of snapshot.cast) assert.ok(next.rules.includes(actor.profile.name));
  }
});

test('split CRLF speech is usable at every stream boundary but never scores as a strict match', () => {
  const raw = '霧が晴れた。\n 凪　\r\n\t「地図の「港」を見て」\n海斗\n「はい」';
  const { snapshot } = harbor();
  const assessment = read(raw, snapshot);
  assert.deepEqual(assessment.items.map(r => r.part.speakerId), [null, 'harbor-nagi', 'harbor-kaito']);
  assert.deepEqual(speakerAnalysis(assessment), { version: 'speaker-2', recoveredLines: [3,5],
    strictFormat: false, strictIdentified: false, parsedIdentified: true, usableAfterRecovery: true });
  for (let i = 0; i <= raw.length; i++) {
    const parser = new OutputParser(snapshot, 3);
    parser.append(raw.slice(0, i));
    parser.preview();
    parser.append(raw.slice(i));
    assert.deepEqual(parser.finish(true).items, assessment.items);
  }
  assert.equal(speakerAnalysis(read('凪「はい」')).strictFormat, true);
  assert.equal(speakerAnalysis(read('凪　「はい」')).strictFormat, false);
  assert.equal(speakerAnalysis(read('霧が晴れた。')).parsedIdentified, null);
});

test('no attribution to a prior speaker, ambiguous alias, distant name, broken or combined quote', () => {
  for (const raw of ['凪「はい」\n「次は？」','凪\n\n「はい」','未知\n「はい」','凪は言った。\n「はい」',
    '凪\n「まだ','凪\n「はい」海斗「次は？」','凪\n「はい」\n「次は？」']) {
    const assessment = read(raw);
    assert.equal(assessment.blocked, true, raw);
    assert.equal(speakerAnalysis(assessment).parsedIdentified, false);
    assert.equal(speakerAnalysis(assessment).usableAfterRecovery, false);
  }
  const { snapshot } = harbor();
  snapshot.cast[0].profile.aliases = '案内役、なぎ';
  snapshot.cast[2].profile.aliases = '案内役';
  assert.equal(read('案内役\n「はい」', snapshot).blocked, true);
  assert.equal(read('なぎ\n「はい」', snapshot).items[0].part.speakerId, 'harbor-nagi');
});

test('protected speakers remain blocked across whitespace, blank lines, and incomplete quotes', () => {
  for (const raw of ['藍 「はい」','　藍 \r\n　「先へ」','藍\n\t\n「はい」','藍\n「未完','藍\n『はい』','凪「どうぞ」\n藍\n「はい」']) {
    const assessment = read(raw);
    assert.ok(assessment.issues.some(i => i.kind === 'control'), raw);
    assert.equal(assessment.blocked, true);
    assert.equal(speakerAnalysis(assessment).usableAfterRecovery, false);
    const parser = new OutputParser(harbor().snapshot, 3);
    parser.append(raw + '\n');
    assert.ok(!parser.preview().parts.some(r => r.speakerId === 'harbor-ai'));
  }
});

test('revised harbor review distinguishes direct requests, AI questions, waiting and ignored directions', () => {
  const scene = harbor();
  const flags = (raw, mode = 'direction', kept = raw) => reevaluateHarbor(scene, scene.inputs.find(i => i.mode === mode),
    raw, { kept, keptChars: kept.length }, true).flags;
  const ask = '凪「藍さんは？」';
  const more = ask + '\n海斗「僕はこちらです」\n凪「では先へ」';
  assert.equal(flags(more, 'dialogue').continued, true);
  assert.equal(flags(more).direction, true);
  assert.equal(flags(ask + '\n「名前なしの続き」').continued, true);
  assert.equal(flags('凪「藍さん、地図です」\n海斗「先に行きましょう」').direction, true);
  assert.equal(flags(more, 'direction', ask).continued, false);
  assert.equal(flags(ask + '\n凪は藍の返事を待った。').direction, false);
  assert.equal(flags('凪\n「藍さんは？」\n海斗\n「僕はこちら」').continued, true);
  assert.equal(flags('凪「藍さん、選んでください」\n海斗「出発です」').continued, true);
  assert.equal(flags('凪「藍さん、地図です」\n凪は返事を待たず歩き始めた。').direction, true);
  assert.equal(flags('凪「藍さん、どちらに行きましょうか？」').direction, false);
  assert.equal(flags('凪「海斗、どうしますか？」\n海斗「待とう」').continued, false);
  assert.equal(flags('凪「霧かな？」\n海斗「そうですね」', 'dialogue').continued, false);
});
