import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProfile } from '../src/core/domain/profile.ts';
import { profilePreview } from '../src/core/domain/profile-preview.ts';

test('character payload is stable, omits display metadata and preserves free text', () => {
  const profile = { ...blankProfile('月🌙'), voice: '丁寧', notes: '## 月\n[月:名称≡<春月>]\n  余白\n' };
  const extra = { updatedAt: 'today', bubbleColor: '#963399', appearance: { iconId: 'art' }, ...profile };
  const preview = profilePreview(profile);
  assert.equal(preview.text, profilePreview(extra).text);
  assert.deepEqual(Object.keys(JSON.parse(preview.text)), ['名前', '口調', '自由記述・キャラブック']);
  assert.equal(JSON.parse(preview.text)['自由記述・キャラブック'], profile.notes);
  assert.equal(preview.characters, Array.from(preview.text).length);
  assert.ok(preview.estimatedTokens > 0);
});
