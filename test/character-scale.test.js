import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { Saves } from '../src/application/saves.ts';
import { Characters } from '../src/application/characters.ts';
import { MemoryStorage } from '../src/storage/memory-storage.ts';
import { blankAppearance, blankProfile } from '../src/core/domain/profile.ts';
import { meta } from './domain-fixture.js';

test('catalog filters 1200 long records using projections without writing or copying the full dataset', async t => {
  const store = new MemoryStorage();
  const saves = new Saves(store);
  await saves.open();
  const notes = '≡日本語の設定🌒'.repeat(1400);
  saves.edit(data => {
    for (let i = 0; i < 1200; i++) {
      data.characters.push({ ...meta('cast-' + i), profile: { ...blankProfile('人物 ' + i), notes },
        tags: [i % 2 ? '西' : '東'], appearance: blankAppearance(), favorite: i % 4 === 0 });
    }
  });
  await saves.flush();
  saves.snapshot = () => { throw new Error('list must use projected data'); };
  const characters = new Characters(saves);
  const start = performance.now();
  assert.equal(characters.list().length, 1200);
  assert.equal(characters.list({ tag: '東', favorites: true }).length, 300);
  assert.ok(characters.list({ query: '人物 99' }).length > 0);
  assert.equal(characters.detail('cast-9').profile.notes, notes);
  t.diagnostic('Catalog and three read operations: ' + Math.round(performance.now() - start) + ' ms');
  assert.equal(saves.revision, 1);
  assert.equal(saves.state, 'saved');
});
