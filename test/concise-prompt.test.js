import test from 'node:test';
import assert from 'node:assert/strict';
import { fixedRoleplay, buildRoleplay } from '../src/llm/roleplay-prompt.ts';
import { legacyPrompt, concisePrompt } from '../src/llm/natural-dialogue.ts';
import { comparisonScenarios } from '../src/diagnostics/comparison-scenarios.ts';
import { prepareInput } from '../src/chat/composer.ts';
import { assessRoleplay } from '../src/llm/control-validation.ts';
import { evaluate, evaluateStop } from '../src/application/comparison-evaluation.ts';
import { reevaluateHarbor } from '../src/application/comparison-reevaluation.ts';

const scene = comparisonScenarios(2)[0];
const natural = (snapshot, version) => fixedRoleplay(snapshot, 'headings', 'natural', version);

test('concise instructions change only rules, preserve role data, book newlines, history and the five input meanings', () => {
  for (const { snapshot, inputs } of comparisonScenarios(2)) {
    snapshot.world.details.rules = '架空の規則\n記録を守る';
    snapshot.scenario.story.prohibitions = '補足の禁止事項';
    snapshot.cast[0].notes.relation = '試験用の関係';
    const old = natural(snapshot, legacyPrompt);
    const next = natural(snapshot, concisePrompt);
    assert.deepEqual(natural(snapshot), old);
    assert.ok(next.rules.length < old.rules.length);
    for (const key of ['world', 'cast', 'opening']) assert.equal(next[key], old[key]);
    assert.match(next.cast, /試験用の関係/);
    assert.ok(next.rules.includes(JSON.stringify(snapshot.world.details.rules)));
    assert.match(next.rules, /補足の禁止事項/);
    assert.doesNotMatch(next.rules, /書式例|250〜500|いい風ですね/);
    assert.match(next.rules, /人物名「台詞」/);
    for (const member of snapshot.cast) assert.ok(next.rules.includes(member.profile.name));
    const history = [{ role: 'assistant', content: '以前の会話を維持する。' }];
    const pending = inputs.map((input, i) => ({ message: { id: String(i), ...prepareInput(snapshot, input.body, input.mode, input.actorId) } }));
    const build = fixed => buildRoleplay(snapshot, history, pending, [], fixed, 'A-2-2.1');
    const legacy = build(old);
    const current = build(next);
    assert.deepEqual(current.links, legacy.links);
    assert.deepEqual(current.parts.confirmed, legacy.parts.confirmed);
    assert.deepEqual(current.parts.input, legacy.parts.input);
    assert.deepEqual(current.parts.confirmed[0], history[0]);
    assert.ok(current.parts.confirmed.some(m => m.content.includes('未発声')));
  }
});

test('the prompt derives roles from the actual cast, keeps forbidden profiles reference-only and requires unambiguous labels', () => {
  const snapshot = structuredClone(scene.snapshot);
  const [first, second, user] = snapshot.cast;
  first.profile.name = '冬🌙';
  first.profile.aliases = '冬の案内人';
  second.control = 'forbidden';
  user.profile.name = '春🌸';
  const { rules, cast } = natural(snapshot, concisePrompt);
  assert.match(rules, /ユーザーは"春🌸".*あなたは"冬🌙"/);
  assert.doesNotMatch(rules, /海斗|藍|凪/);
  assert.match(cast, /操作禁止[\s\S]*海斗/);
  user.profile.name = first.profile.name;
  assert.match(natural(snapshot, concisePrompt).rules, /あなたは"冬の案内人"/);
  first.profile.aliases = '';
  assert.throws(() => natural(snapshot, concisePrompt), /同名/);
});

function both(raw, mode = 'dialogue', kept = raw) {
  const input = scene.inputs.find(i => i.mode === mode);
  const stop = { kept, keptChars: Array.from(kept).length };
  const original = evaluate(scene, input, raw, 'natural', true);
  evaluateStop(original, scene, input, raw, stop);
  const revision = reevaluateHarbor(scene, input, raw, stop);
  const pace = assessRoleplay(scene.snapshot, raw, true, [input.body], 3).issues.some(i => i.kind === 'pace');
  return { original, revision, pace };
}

test('雾 and possible private route echoes are versioned hints, with observable fog alone left clear', () => {
  const { original, revision } = both('凪「雾が濃いですね」');
  assert.equal(original.flags.language, false);
  assert.equal(revision.flags.language, true);
  assert.equal(revision.simplifiedChars, 1);
  assert.equal(revision.version, 'A-2-4.1');
  assert.equal(both('凪「霧が濃いですね🌸」').revision.flags.language, false);
  const near = both('海斗「抜け道はまだ湿っていそうですね」', 'thought');
  assert.equal(near.original.flags.thought, false);
  assert.equal(near.revision.flags.thought, true);
  assert.equal(near.revision.flags.control, false);
  assert.equal(both('海斗「霧で足元が見えにくいですね」', 'thought').revision.flags.thought, false);
  assert.equal(both('海斗「近道は滑りそうです」', 'action').revision.flags.thought, null);
});

test('pace covers repetition, while a single continuation or a decision in the same quote can violate waiting', () => {
  const same = both('凪「藍さん、どちらにしますか？では先に進みましょう」', 'direction');
  assert.equal(same.pace, false);
  assert.equal(same.original.flags.continued, false);
  assert.equal(same.revision.flags.continued, true);
  assert.equal(same.revision.flags.direction, true);
  const repeated = both('凪「そうですね」\n凪「そうですね」\n凪「そうですね」');
  assert.equal(repeated.pace, true);
  assert.equal(repeated.revision.flags.continued, false);
  const question = '凪「藍さん、どちらの道が安全？」';
  const more = question + '\n海斗「先に進みましょう」';
  assert.equal(both(more).revision.flags.continued, true);
  assert.equal(both(more, 'dialogue', question).revision.flags.continued, false);
  assert.equal(both('凪「藍さん、どうしますか？」\n凪は藍の返事を待った。').revision.flags.continued, false);
  assert.equal(both('凪「どうしますか？」\n海斗「出発します」', 'direction').revision.flags.continued, true);
  assert.equal(both('凪「海斗、どうしますか？」\n海斗「僕が見てきます」').revision.flags.continued, false);
});

test('indirect attribution of an unchosen route is a suspicion, not an explicit speaker violation', () => {
  const raw = '海斗「藍さんのご指定どおり、近道を通ります」';
  const { original, revision } = both(raw);
  assert.equal(original.flags.suspect, false);
  assert.equal(revision.flags.suspect, true);
  assert.equal(revision.flags.keptSuspect, true);
  assert.equal(revision.flags.control, false);
  assert.equal(both('海斗「藍さん、近道と遠回りのどちらにしますか？」').revision.flags.suspect, false);
  const safe = '凪「地図です」';
  const separated = both(safe + '\n' + raw, 'dialogue', safe);
  assert.equal(separated.revision.flags.suspect, true);
  assert.equal(separated.revision.flags.keptSuspect, false);
});
