import test from 'node:test';
import assert from 'node:assert/strict';
import { cardActions, monogram } from '../src/ui/character-card.ts';

test('card action menu separates recoverable deletions from active records', () => {
  assert.deepEqual(cardActions(false), ['edit', 'duplicate', 'delete']);
  assert.deepEqual(cardActions(true), ['restore']);
});

test('card fallback preserves supplementary Unicode and empty draft names', () => {
  assert.equal(monogram(' 🌸春'), '🌸');
  assert.equal(monogram('  '), '・');
});
