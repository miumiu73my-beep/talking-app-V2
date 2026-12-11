import { control } from './catalog.ts';
import type { Control, ScenarioCast, RoomSnapshot } from './catalog.ts';
import type { Dataset } from './dataset.ts';

export function aiCanControl(role: Control | undefined): boolean {
  return role === 'ai-main' || role === 'ai-sub';
}

export function aiSpeakers(cast: readonly RoomSnapshot['cast'][number][]): string[] {
  return cast.filter(member => aiCanControl(member.control)).map(member => member.characterId);
}

export type CastSelection = Pick<ScenarioCast, 'characterId' | 'variantId' | 'control'>;

export function validateCastSelection(data: Dataset, worldId: string, selection: CastSelection): void {
  if (!control(selection.control)) throw new Error('操作権の指定が無効です。');
  if (!data.worlds.some(world => world.id === worldId && world.deletedAt === null)) throw new Error('AUが見つかりません。');
  if (!data.characters.some(character => character.id === selection.characterId && character.deletedAt === null)) {
    throw new Error('キャラクターを配役できません。');
  }
  if (selection.variantId !== null && !data.variants.some(variant => variant.id === selection.variantId &&
      variant.worldId === worldId && variant.characterId === selection.characterId && variant.deletedAt === null)) {
    throw new Error('同じキャラクター・AUの差分を選択してください。');
  }
}
