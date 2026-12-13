import test from 'node:test';
import assert from 'node:assert/strict';
import { getStartupView } from '../src/application/startup.ts';
test('startup model works without DOM or Layla and does not claim SDK readiness', () => {
  const view = getStartupView();
  assert.equal(view.title,'Talking Novel V2');
  assert.match(view.subtitle,/STEP 6/);
  assert.match(view.environment,/SDK 7\.8\.1/);
  assert.match(view.limitations,/ローカル推論を選/);
  assert.deepEqual(view,getStartupView());
  assert.ok(Object.isFrozen(view));
});
