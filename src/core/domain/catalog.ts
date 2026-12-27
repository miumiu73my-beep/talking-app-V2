import { castNotes, episodeDetails, roleplay, scenarioDisplay, scenarioListing, starting, storyDetails, worldDetails } from './scenario-settings.ts';
import { isRecord, id, instant, integer, boolean, object, string, text, oneOf, nullable, array } from './schema.ts';
import type { Rule, Shape } from './schema.ts';
import { appearance, appearanceOverrides, applyAppearance, applyProfile, legacyOverrides, legacyProfile, profile, profileOverrides } from './profile.ts';

export const metadata = { id, createdAt: instant, updatedAt: instant, deletedAt: nullable(instant) };
export const legacyCharacter = object({ ...metadata, profile: legacyProfile });
const characterFields = { ...metadata, profile, appearance, tags: array(text), favorite: boolean };
const ordinaryCharacter = object(characterFields);
const importedCharacter = object({ ...characterFields, importSource: string });
export const character: Rule<Shape<typeof importedCharacter> | (Shape<typeof ordinaryCharacter> & { importSource?: never })> =
  (value): value is Shape<typeof character> => ordinaryCharacter(value) || importedCharacter(value);
const worldFields = { name: text, description: string };
export const worldV2 = object({ ...metadata, ...worldFields });
export const world = object({ ...metadata, ...worldFields, details: worldDetails });
const variantFields = { ...metadata, characterId: id, worldId: id };
export const legacyVariant = object({ ...variantFields, overrides: legacyOverrides });
export const variant = object({ ...variantFields, overrides: profileOverrides, appearance: appearanceOverrides });
const scenarioFields = { name: text, premise: string, goal: string, rules: string };
const fixedScenario = { story: storyDetails, roleplay, starting, display: scenarioDisplay, loreIds: array(id) };
export const scenarioV2 = object({ ...metadata, worldId: id, ...scenarioFields });
export const scenario = object({ ...metadata, worldId: id, ...scenarioFields, ...fixedScenario,
  listing: scenarioListing, defaultEpisodeId: nullable(id), importSource: string });
export const controlRoles = ['ai-main', 'ai-sub', 'user-only', 'forbidden'] as const;
export const control = oneOf(...controlRoles);
export type Control = Shape<typeof control>;
const castFields = { characterId: id, variantId: nullable(id), control };
const assignment = { ...metadata, ...castFields, scenarioId: id };
export const scenarioCastV2 = object(assignment);
export const scenarioCast = object({ ...assignment, order: integer, notes: castNotes });
const episodeFields = { name: text, opening: string };
export const episodeV2 = object({ ...metadata, scenarioId: id, ...episodeFields });
export const episode = object({ ...metadata, scenarioId: id, ...episodeFields, order: integer, details: episodeDetails });
const snapshotV2Fields = {
  world: object({ id, ...worldFields }),
  scenario: object({ id, ...scenarioFields }),
  episode: nullable(object({ id, ...episodeFields })),
};
export const legacySnapshot = object({ ...snapshotV2Fields, cast: array(object({ ...castFields, profile: legacyProfile })) });
export const snapshotV2 = object({ ...snapshotV2Fields, cast: array(object({ ...castFields, profile, appearance })) });
export const snapshot = object({
  world: object({ id, ...worldFields, details: worldDetails }),
  scenario: object({ id, ...scenarioFields, ...fixedScenario, coverId: nullable(id) }),
  episode: nullable(object({ id, ...episodeFields, details: episodeDetails })),
  cast: array(object({ ...castFields, profile, appearance, notes: castNotes })),
});
export const loreBook = object({ ...metadata, worldId: id, name: text });
export const loreEntry = object({ ...metadata, loreBookId: id, keywords: array(text), body: text });
export const asset = object({
  ...metadata, roomId: nullable(id), fileName: text, mime: oneOf('image/png', 'image/jpeg', 'image/webp', 'image/gif'),
  bytes: integer,
});
const preferenceFields = {
  ...metadata, appearance: oneOf('system', 'light', 'dark'), replyLength: oneOf('short', 'standard', 'long'),
};
export const preferencesV5 = object(preferenceFields);
const roomOptions = { roomId: id, format: oneOf('number', 'name', 'baseline', 'natural'),
    quality: object({ preset: oneOf('fast', 'standard', 'quality', 'custom'), custom: object({
      length: string, ratio: string, thoughts: string, style: string, viewpoint: string, tense: string, pace: string, initiative: string,
    }) }),
};
const originalOptions = object(roomOptions);
const privateOptions = object({ ...roomOptions, thoughtPolicy: oneOf('P1','P2') });
export const chatPrompts = ['A-2-4.3', 'A-2-4.2', 'A-2-4.1'] as const;
export type ChatPrompt = typeof chatPrompts[number];
const promptRule = oneOf(...chatPrompts);
const optionRule: Rule<Shape<typeof originalOptions> & {
  thoughtPolicy?: 'P1' | 'P2'; autoAccept?: boolean; promptVersion?: ChatPrompt;
}> = (value): value is Shape<typeof optionRule> => {
  if (!isRecord(value)) return false;
  const { autoAccept, promptVersion, ...prior } = value;
  return (!('autoAccept' in value) || boolean(autoAccept)) &&
    (!('promptVersion' in value) || promptRule(promptVersion)) &&
    (originalOptions(prior) || privateOptions(prior));
};
const generationOptions = object({
  context: (value: unknown): value is number => integer(value) && value >= 256 && value <= 2097152,
  rooms: array(optionRule),
});
const extendedPreferences = object({ ...preferenceFields, generation: generationOptions });
export const preferences: Rule<Shape<typeof extendedPreferences> | (Shape<typeof preferencesV5> & { generation?: never })> =
  (value): value is Shape<typeof preferences> => preferencesV5(value) || extendedPreferences(value);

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
