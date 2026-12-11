import { id, instant, integer, boolean, object, string, text, oneOf, nullable, array } from './schema.ts';
import type { Rule, Shape } from './schema.ts';
import { appearance, appearanceOverrides, applyAppearance, applyProfile, legacyOverrides, legacyProfile, profile, profileOverrides } from './profile.ts';

export const metadata = { id, createdAt: instant, updatedAt: instant, deletedAt: nullable(instant) };
export const legacyCharacter = object({ ...metadata, profile: legacyProfile });
const characterFields = { ...metadata, profile, appearance, tags: array(text), favorite: boolean };
const ordinaryCharacter = object(characterFields);
const importedCharacter = object({ ...characterFields, importSource: string });
export const character: Rule<Shape<typeof importedCharacter> | (Shape<typeof ordinaryCharacter> & { importSource?: never })> =
  (value): value is Shape<typeof character> => ordinaryCharacter(value) || importedCharacter(value);
export const world = object({ ...metadata, name: text, description: string });
const variantFields = { ...metadata, characterId: id, worldId: id };
export const legacyVariant = object({ ...variantFields, overrides: legacyOverrides });
export const variant = object({ ...variantFields, overrides: profileOverrides, appearance: appearanceOverrides });
export const scenario = object({
  ...metadata, worldId: id, name: text, premise: string, goal: string, rules: string,
});
export const controlRoles = ['ai-main', 'ai-sub', 'user-only', 'forbidden'] as const;
export const control = oneOf(...controlRoles);
export type Control = Shape<typeof control>;
const castFields = { characterId: id, variantId: nullable(id), control };
export const scenarioCast = object({ ...metadata, ...castFields, scenarioId: id });
export const episode = object({ ...metadata, scenarioId: id, name: text, opening: string });
const snapshotFields = {
  world: object({ id, name: text, description: string }),
  scenario: object({ id, name: text, premise: string, goal: string, rules: string }),
  episode: nullable(object({ id, name: text, opening: string })),
};
export const legacySnapshot = object({ ...snapshotFields, cast: array(object({ ...castFields, profile: legacyProfile })) });
export const snapshot = object({ ...snapshotFields, cast: array(object({ ...castFields, profile, appearance })) });
export const loreBook = object({ ...metadata, worldId: id, name: text });
export const loreEntry = object({ ...metadata, loreBookId: id, keywords: array(text), body: text });
export const asset = object({
  ...metadata, roomId: nullable(id), fileName: text, mime: oneOf('image/png', 'image/jpeg', 'image/webp', 'image/gif'),
  bytes: integer,
});
export const preferences = object({
  ...metadata, appearance: oneOf('system', 'light', 'dark'), replyLength: oneOf('short', 'standard', 'long'),
});

export type Character = Shape<typeof character>;
export type CharacterVariant = Shape<typeof variant>;
export type World = Shape<typeof world>;
export type Scenario = Shape<typeof scenario>;
export type ScenarioCast = Shape<typeof scenarioCast>;
export type Episode = Shape<typeof episode>;
export type LoreBook = Shape<typeof loreBook>;
export type LoreEntry = Shape<typeof loreEntry>;
export type Asset = Shape<typeof asset>;
export type Preferences = Shape<typeof preferences>;
export type RoomSnapshot = Shape<typeof snapshot>;

export function resolveProfile(base: Character, override: CharacterVariant | null): Character['profile'] {
  if (override && override.characterId !== base.id) throw new Error('Variant belongs to a different character');
  return override ? applyProfile(base.profile, override.overrides) : { ...base.profile };
}

export function resolveAppearance(base: Character, override: CharacterVariant | null): Character['appearance'] {
  if (override && override.characterId !== base.id) throw new Error('Variant belongs to a different character');
  return override ? applyAppearance(base.appearance, override.appearance)
    : { ...base.appearance, imageIds: [...base.appearance.imageIds] };
}

export function isAssetFileName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}\.(?:png|jpe?g|webp|gif)$/.test(name);
}
