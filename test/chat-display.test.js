import test from 'node:test';
import assert from 'node:assert/strict';
import { initialDisplay, displayImages } from '../src/ui/chat-display.ts';

test('mode changes are presentation only and simple mode suppresses all image loading', () => {
  const settings = initialDisplay('invalid-local-setting');
  assert.equal(settings.mode, 'chat');
  assert.deepEqual(displayImages({ ...settings, mode: 'chat', background: true }), { avatars: true, background: true });
  assert.deepEqual(displayImages({ ...settings, mode: 'novel', background: true }), { avatars: false, background: true });
  assert.deepEqual(displayImages({ ...settings, mode: 'simple', background: true }), { avatars: false, background: false });
});
