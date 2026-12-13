import test from 'node:test';
import assert from 'node:assert/strict';
import { segmentPresentation } from '../src/ui/chat-message.ts';
import { story } from './domain-fixture.js';

test('speaker IDs, kinds and snapshot role distinguish same names and unknown speakers', () => {
  const first = story().rooms[0].snapshot.cast[0];
  const others = ['ai-main', 'ai-sub', 'forbidden'].map(role => ({ ...first, characterId: role, control: role }));
  const cast = new Map([first, ...others].map(member => [member.characterId, member]));
  const view = (kind, speakerId) => segmentPresentation({ kind, speakerId, text: '原文🌙' }, cast);
  assert.equal(view('dialogue', 'hero').side, 'user');
  assert.equal(view('action', 'ai-main').side, 'ai');
  assert.equal(view('thought', 'ai-sub').speaker.characterId, 'ai-sub');
  assert.equal(view('action', 'forbidden').side, 'unknown');
  assert.equal(view('dialogue', 'absent').speaker, undefined);
  assert.equal(view('narration', 'hero').side, 'narration');
});
