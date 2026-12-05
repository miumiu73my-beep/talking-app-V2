import test from 'node:test';
import assert from 'node:assert/strict';
import { getStartupView } from '../src/application/startup.ts';
test('startup model works without DOM or Layla and does not claim SDK readiness', () => {
  const view = getStartupView();
  assert.equal(view.title,'Talking Novel V2');
  assert.match(view.subtitle,/STEP 2-3/);
  assert.match(view.environment,/依存関係のみ/);
  assert.match(view.limitations,/未実装/);
  assert.deepEqual(view,getStartupView());
  assert.ok(Object.isFrozen(view));
});
