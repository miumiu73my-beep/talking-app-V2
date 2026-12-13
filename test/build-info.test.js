import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildInfo } from '../src/core/build-info.ts';
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const manifest = JSON.parse(readFileSync(new URL('../public/app.json', import.meta.url), 'utf8'));
test('build metadata matches package and manifest', () => {
  assert.equal(buildInfo.name, manifest.title);
  assert.equal(buildInfo.version, pkg.version);
  assert.equal(buildInfo.sdkVersion, pkg.dependencies['@layla-network/sdk']);
});
test('manifest uses local JPEG and identifies this build as a prototype', () => {
  assert.equal(manifest.iconUri, 'icon.jpg');
  assert.match(manifest.description, /ローカル推論を選/);
  assert.equal(buildInfo.stage, 'STEP 6');
  assert.ok(Object.isFrozen(buildInfo));
});
