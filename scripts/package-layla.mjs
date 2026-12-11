import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import './verify-dist.mjs';

const files = ['index.html', 'app.json', 'icon.jpg'];
const output = resolve('review/talking-novel-v2-layla.zip');
mkdirSync('review', { recursive: true });
const temporary = mkdtempSync(resolve('review/layla-'));
try {
  const archive = resolve(temporary, 'app.zip');
  execFileSync('zip', ['-q', '-X', '-j', archive, ...files], { cwd: 'dist' });
  const entries = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' }).trimEnd().split('\n');
  assert.deepEqual(entries.sort(), [...files].sort());
  execFileSync('unzip', ['-tq', archive]);
  for (const name of files) {
    assert.deepEqual(execFileSync('unzip', ['-p', archive, name]), readFileSync(resolve('dist', name)));
  }
  renameSync(archive, output);
  console.log('Verified Layla ZIP: ' + output);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
