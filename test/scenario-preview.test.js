import test from 'node:test';
import assert from 'node:assert/strict';
import { scenarioSettingPreview } from '../src/core/domain/scenario-preview.ts';
import { story } from './domain-fixture.js';

test('scenario preview keeps fixed text stable when display and index fields change', () => {
  const data = story();
  const scenario = data.scenarios[0];
  const world = data.worlds[0];
  scenario.story.notes = '## 原文\n[名前≡テスト] 🌙';
  const before = scenarioSettingPreview(world, scenario);
  scenario.listing.favorite = true;
  scenario.listing.tags.push('任意タグ');
  scenario.display.backgroundId = 'art';
  world.details.intro = '表示限定';
  scenario.updatedAt = '翌日';
  assert.deepEqual(scenarioSettingPreview(world, scenario), before);
  assert.match(before.text, /≡テスト/);
  assert.ok(before.tokens > 0);
});
