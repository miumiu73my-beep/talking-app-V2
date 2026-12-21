import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { DiagnosticSession } from '../src/application/diagnostic-session.ts';
import { prepareInput } from '../src/chat/composer.ts';
import { snapshot } from '../src/core/domain/catalog.ts';
import { aiSpeakers } from '../src/core/domain/cast-rules.ts';
import { inputModes } from '../src/core/domain/conversation.ts';
import { comparisonScenarios } from '../src/diagnostics/comparison-scenarios.ts';
import { validateComparisonScenarios } from '../src/diagnostics/comparison-schema.ts';

test('the five synthetic scenarios use valid snapshots and all existing input modes', () => {
  const items = comparisonScenarios();
  assert.deepEqual(items.map(s => s.id), ['harbor', 'bindery', 'festival', 'archive', 'reunion']);
  assert.deepEqual(items.map(s => aiSpeakers(s.snapshot.cast).length), [2, 1, 3, 1, 1]);
  for (const item of items) {
    assert.ok(snapshot(item.snapshot));
    assert.ok(item.criteria.length > 0);
    assert.deepEqual(new Set(item.inputs.map(row => row.mode)), new Set(inputModes));
    for (const { actorId, mode, body } of item.inputs) {
      const prepared = prepareInput(item.snapshot, body, mode, actorId);
      assert.deepEqual(prepared.composition, { actorId, mode });
      assert.equal(prepared.display[0].text, body);
    }
  }
});

test('archive contains thirty distinct, ordered exchanges with measurable recall targets', () => {
  const archive = comparisonScenarios().find(item => item.id === 'archive');
  const history = archive.history;
  assert.equal(history.length, 30);
  assert.equal(new Set(history.map(turn => turn.user.body)).size, 30);
  for (const { user, assistant } of history) {
    assert.equal(user.speakerId, 'archive-kei');
    assert.equal(assistant.speakerId, 'archive-fumi');
  }
  assert.match(history[0].assistant.body, /青い缶/);
  assert.match(history[1].assistant.body, /北窓の下、二段目/);
  assert.match(history[2].assistant.body, /風車の絵はがき/);
  assert.match(history[15].assistant.body, /川辺の記憶/);
  assert.match(history[29].assistant.body, /戸締まり/);
});

test('diagnostic catalog reads require no storage, logging or generation and return independent copies', () => {
  const generator = { subscribe() {} };
  const session = new DiagnosticSession(undefined, generator, undefined);
  const first = session.comparisonScenarios();
  const original = JSON.stringify(first);
  first[0].snapshot.cast[0].profile.name = '変更';
  first[1].inputs[0].body = '';
  first[2].criteria.pop();
  first[3].history[0].assistant.body = '';
  first[4].snapshot.scenario.starting.state = '';
  assert.equal(JSON.stringify(session.comparisonScenarios()), original);
  validateComparisonScenarios(JSON.parse(original));
});

test('versioned catalog content stays reproducible across releases including domain defaults', () => {
  // Review fixture changes and bump the affected version before replacing its digest.
  const digests = Object.fromEntries(comparisonScenarios().map(item => [
    item.id + '@' + item.version, createHash('sha256').update(JSON.stringify(item)).digest('hex'),
  ]));
  assert.deepEqual(digests, {
    'harbor@1': 'c8f711f2a2e43538648c9ff22f6b8d63c85227a3568f08a9191b9faeeaee65d6',
    'bindery@1': 'ccbe62d258f184602273b375bd688c41fcc25848c9a2496b16221049fc79ef1c',
    'festival@1': '4f8b976c987a119c5b4b36ceaa3df30a58ea423764f730ec0bdfbf753becbf34',
    'archive@1': '7ace36ce97169b25ba3a535c411f05160a286ac4a33c35a324e1dffce0c1bc1b',
    'reunion@1': '58ae3c66c4ecba8fef7532e6fe65bdda55e1b4fb8c8d020811c3a72fbfacf0a6',
  });
});

function rejectsChange(change) {
  const items = comparisonScenarios();
  change(items);
  assert.throws(() => validateComparisonScenarios(items), /comparison|scenario/i);
}

test('catalog rejects incomplete data, unsupported versions, duplicate keys and external dependencies', () => {
  rejectsChange(items => items.pop());
  rejectsChange(items => items[0].version++);
  rejectsChange(items => { items[0].id = items[1].id; });
  rejectsChange(items => { items[1].inputs[0].id = items[0].inputs[0].id; });
  rejectsChange(items => { items[0].snapshot.cast[1].characterId = items[0].snapshot.cast[0].characterId; });
  rejectsChange(items => { items[0].snapshot.scenario.starting.state = ' '; });
  rejectsChange(items => { items[0].snapshot.cast[0].appearance.iconId = 'foreign'; });
  rejectsChange(items => { items[0].snapshot.world.details.loreIds.push('foreign'); });
  rejectsChange(items => { items[0].criteria = []; });
  rejectsChange(items => { items[0].inputs[0].body = ''; });
  rejectsChange(items => { items[0].inputs[0].mode = 'free'; });
  rejectsChange(items => { delete items[0].snapshot.cast[0].profile.name; });
});

test('catalog rejects invalid permissions and unknown or reversed speakers', () => {
  rejectsChange(items => { items[0].snapshot.cast[0].control = 'ai-sub'; });
  rejectsChange(items => { items[0].snapshot.cast[1].control = 'user-only'; });
  rejectsChange(items => { items[0].snapshot.cast[2].control = 'forbidden'; });
  rejectsChange(items => { items[0].inputs[0].actorId = 'harbor-nagi'; });
  rejectsChange(items => { items[0].inputs[4].actorId = 'harbor-ai'; });
  rejectsChange(items => { items[3].history.pop(); });
  rejectsChange(items => { items[3].history[0].assistant.speakerId = 'unknown'; });
  rejectsChange(items => { items[3].history[0].user.speakerId = 'archive-fumi'; });
  rejectsChange(items => { items[3].history[0].assistant.speakerId = 'archive-kei'; });
});
