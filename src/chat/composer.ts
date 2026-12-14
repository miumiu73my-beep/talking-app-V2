import type { RoomSnapshot } from '../core/domain/catalog.ts';
import type { Composition, InputMode, Message } from '../core/domain/conversation.ts';

export const characterMode = (mode: InputMode): mode is 'dialogue' | 'action' | 'thought' =>
  mode === 'dialogue' || mode === 'action' || mode === 'thought';

export function prepareInput(snapshot: RoomSnapshot, content: string, mode: InputMode, selected: string | null): {
  composition: Composition; display: Message['display'];
} {
  if (!content.trim()) throw new Error('内容を入力してください。');
  if (mode === 'free' && selected !== null) {
    if (!snapshot.cast.some(member => member.characterId === selected && member.control === 'user-only')) {
      throw new Error('ユーザー専用の担当人物を選んでください。');
    }
    return { composition: { mode, actorId: selected }, display: [{ kind: 'dialogue', speakerId: selected, text: content }] };
  }
  if (characterMode(mode)) {
    const actor = snapshot.cast.find(member => member.characterId === selected && member.control === 'user-only');
    if (!actor) throw new Error('ユーザー専用の担当人物を選んでください。');
    return { composition: { mode, actorId: actor.characterId }, display: [{ kind: mode, speakerId: actor.characterId, text: content }] };
  }
  return { composition: { mode, actorId: null }, display: [{ kind: 'narration', speakerId: null, text: content }] };
}
