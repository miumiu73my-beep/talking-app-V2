import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { permits, findImports, cycles, checkArchitecture } from '../scripts/check-architecture.mjs';
test('layer rules block cross-feature, UI to SDK/storage and application to adapters', () => {
  assert.ok(permits('application/run.ts','chat/history.ts'));
  assert.ok(permits('application/run.ts','application/ports/llm.ts'));
  assert.ok(permits('adapters/layla.ts','application/ports/llm.ts'));
  assert.ok(permits('storage/sql.ts','application/ports/db.ts'));
  assert.ok(permits('bootstrap/start.ts','adapters/layla.ts'));
  for (const [a,b] of [['ui/view.ts','storage/sql.ts'],['ui/view.ts','adapters/layla.ts'],['ui/view.ts','application/ports/db.ts'],['application/run.ts','adapters/layla.ts'],['application/run.ts','storage/sql.ts'],['application/ports/db.ts','application/run.ts'],['chat/history.ts','memory/lore.ts'],['core/id.ts','chat/history.ts'],['adapters/layla.ts','application/run.ts']]) {
    assert.equal(permits(a,b),false,a+' -> '+b);
  }
});
test('AST detects imports including re-exports, type queries and dynamic imports', () => {
  const r=findImports("import type { X } from './x.ts'; export { y } from './y.ts'; type T = import('./t.ts').T; import('./d.ts'); import(path); require('x');");
  assert.deepEqual(r.imports,['./x.ts','./y.ts','./t.ts','./d.ts']);
  assert.equal(r.errors.length,2);
});
test('cycle detection includes same-module cycles', () => {
  assert.deepEqual(cycles(new Map([['a',['b']],['b',[]]])),[]);
  assert.equal(cycles(new Map([['a',['b']],['b',['a']]])).length,1);
});
test('actual application respects architecture', () => {
  assert.deepEqual(checkArchitecture(fileURLToPath(new URL('../',import.meta.url))),[]);
});
test('checker rejects illegal source imports', () => {
  const root=mkdtempSync(join(tmpdir(),'tnv2-arch-'));
  try {
    for(const dir of ['ui','storage','adapters'])mkdirSync(join(root,'src',dir),{recursive:true});
    writeFileSync(join(root,'src/storage/db.ts'),'export const x=1;');
    writeFileSync(join(root,'src/ui/view.ts'),"import {x} from '../storage/db.ts'; import {LaylaSDK} from '@layla-network/sdk';");
    writeFileSync(join(root,'src/adapters/layla.ts'),"import {LaylaSDK} from '@layla-network/sdk';");
    const errors=checkArchitecture(root);
    assert.equal(errors.length,2);
    assert.ok(errors.every(e=>e.startsWith('ui/view.ts')));
  } finally { rmSync(root,{recursive:true,force:true}); }
});
