import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoleplay, fixedRoleplay } from '../src/llm/roleplay-prompt.ts';
import { assembleRequest } from '../src/llm/request.ts';
import { story } from './domain-fixture.js';

test('the snapshot produces stable Japanese fixed sections without display metadata', () => {
  const data = story();
  const snapshot = data.rooms[0].snapshot;
  snapshot.scenario.rules = '火を消してはいけない';
  snapshot.scenario.display.backgroundId = 'internal-image-id';
  snapshot.episode = { id: 'secret-id', name: '朝', opening: '作者の最初の一文', details: {
    time: '早朝', place: '港', segments: [], intro: '', state: '', situation: '', dialogue: '', action: '', narration: '', notes: '',
  }};
  const message = { ...data.messages[0], display: [{ kind: 'narration', speakerId: null, text: '  港へ行こう🌅\n' }],
    composition: { mode: 'direction', actorId: null } };
  const make = () => buildRoleplay(snapshot, [], [{ message }]).parts;
  const before = assembleRequest(make());
  snapshot.scenario.display.chatStyle = 'novel';
  snapshot.cast[0].appearance.bubbleColor = '#ee0000';
  data.characters[0].profile.name = '現在の名前';
  assert.deepEqual(assembleRequest(make()), before);
  assert.equal(before[1].content, '進行指示\n  港へ行こう🌅\n');
  assert.match(before[0].content, /火を消してはいけない|別世界/);
  assert.equal(before[0].content.split('作者の最初の一文').length, 2);
  assert.doesNotMatch(before[0].content, /#ee0000|internal-image-id|secret-id|au-hero|現在の名前/);
  assert.match(fixedRoleplay(snapshot, 'compact').rules, /^≡/);
  assert.deepEqual(Object.keys(fixedRoleplay(snapshot)), ['rules', 'world', 'cast', 'opening']);
});

test('history append preserves the fixed portion and variable content limits the reusable prefix', async () => {
  const { contextBudget } = await import('../src/llm/context-budget.ts');
  const { prefix } = await import('../src/diagnostics/metrics.ts');
  const room = story().rooms[0];
  const message = story().messages[0];
  const fixed = fixedRoleplay(room.snapshot);
  const variable = [{ role: 'user', content: '今回だけの補足' }];
  const initial = buildRoleplay(room.snapshot, [], [{ message }]).parts;
  const repeat = buildRoleplay(room.snapshot, [initial.input, { role: 'assistant', content: 'N: 朝になった。' }],
    [{ message }], variable).parts;
  const comparison = prefix(assembleRequest(initial), assembleRequest(repeat));
  assert.equal(comparison.commonWholeMessages, 2);
  assert.equal(repeat.variable[0], variable[0]);
  assert.equal(contextBudget(fixed, repeat, 256).reason, 'fixed');
  assert.equal(contextBudget(fixed, { ...repeat, confirmed: [{ role: 'user', content: '港'.repeat(7000) }] }, 6000).reason, 'history');
  assert.equal(contextBudget(fixed, repeat, 8192).reason, null);
});

test('presets change only the request tail and reserve, and default to the saved scenario', async () => {
  const { initialQuality, presetInstructions } = await import('../src/llm/quality-preset.ts');
  const data = story();
  const room = data.rooms[0];
  const input = [{ message: data.messages[0] }];
  const snapshot = room.snapshot;
  const fast = presetInstructions(snapshot.scenario, { ...initialQuality(snapshot.scenario), preset: 'fast' });
  const quality = presetInstructions(snapshot.scenario, { ...initialQuality(snapshot.scenario), preset: 'quality' });
  assert.match(fast.variable[0].content, /100〜250/);
  assert.match(quality.variable[0].content, /500〜1,000/);
  assert.ok(quality.reserve > fast.reserve);
  assert.deepEqual(buildRoleplay(snapshot, [], input, fast.variable).parts.fixed,
    buildRoleplay(snapshot, [], input, quality.variable).parts.fixed);
  const settings = initialQuality(snapshot.scenario);
  assert.equal(presetInstructions(snapshot.scenario, settings).variable.length, 0);
  settings.preset = 'custom';
  settings.custom.thoughts = '控えめ';
  assert.match(presetInstructions(snapshot.scenario, settings).variable[0].content, /心理描写の頻度 "控えめ"/);
});
