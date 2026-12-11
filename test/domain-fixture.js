import { defaultCast, defaultWorld, scenarioDefaults } from '../src/core/domain/scenario-settings.ts';
import { blankAppearance, blankProfile, inheritAppearance, inheritProfile } from '../src/core/domain/profile.ts';
import { emptyDataset } from '../src/core/domain/dataset.ts';
import { createRoomSnapshot } from '../src/core/domain/snapshot.ts';
export const now = '2026-12-11T00:00:00.000Z';
export const meta = id => ({ id, createdAt: now, updatedAt: now, deletedAt: null });

export function story() {
  const data = emptyDataset();
  data.worlds.push({ details: defaultWorld(), ...meta('world'), name: '花火🎆', description: '日本語' });
  data.characters.push({ ...meta('hero'), profile: { ...blankProfile('花'), description: '共通', voice: '穏やか' }, appearance: blankAppearance(), tags: [], favorite: false });
  data.variants.push({ ...meta('au-hero'), worldId: 'world', characterId: 'hero',
    overrides: { ...inheritProfile(), description: '別世界', voice: '' }, appearance: inheritAppearance() });
  data.scenarios.push({ ...scenarioDefaults(), ...meta('story'), worldId: 'world', name: '話', premise: '', goal: '', rules: '' });
  data.casts.push({ order: 0, notes: defaultCast(), ...meta('cast'), scenarioId: 'story', characterId: 'hero', variantId: 'au-hero', control: 'user-only' });
  for (const [roomId, branchId] of [['room', 'root'], ['other-room', 'other-root']]) {
    data.rooms.push({ favorite: false, lastUsedAt: now, ...meta(roomId), name: roomId, snapshot: createRoomSnapshot(data, 'story', null), activeBranchId: branchId });
    data.branches.push({ ...meta(branchId), roomId, name: '本編', fork: null });
  }
  data.messages.push({ ...meta('message'), roomId: 'room', branchId: 'root', sequence: 0, state: 'confirmed',
    origin: 'user', generationId: null, editedFromId: null,
    display: [{ kind: 'dialogue', speakerId: 'hero', text: 'こんにちは🎆' }],
    sent: { role: 'user', content: '別の表現' } });
  return data;
}
