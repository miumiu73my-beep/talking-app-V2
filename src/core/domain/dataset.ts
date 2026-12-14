import { metadata, asset, character, legacyCharacter, legacyVariant, episode, loreBook, loreEntry, preferences, preferencesV5, scenario, scenarioCast, scenarioV2, scenarioCastV2, episodeV2, worldV2, variant, world } from './catalog.ts';
import { branch, chatRoom, roomV2, legacyRoom, checkpoint, draft, draftV3, generation, generationV4, generationV5, memory, message, messageV3 } from './conversation.ts';
import { array, id, integer, nullable, object, oneOf, text } from './schema.ts';
import type { Shape } from './schema.ts';


export const SCHEMA_VERSION = 6;
const legacyImport = object({
  ...metadata, fingerprint: text, raw: text, warnings: array(text),
  branches: array(object({ sourceId: text, parentId: nullable(text), forkTurn: nullable(integer), roomId: id })),
});
export type LegacyImport = Shape<typeof legacyImport>;
export const collections = {
  characters: array(character), variants: array(variant), worlds: array(world), scenarios: array(scenario),
  casts: array(scenarioCast), episodes: array(episode), rooms: array(chatRoom), branches: array(branch),
  messages: array(message), generations: array(generation), memories: array(memory), loreBooks: array(loreBook),
  loreEntries: array(loreEntry), assets: array(asset), preferences: array(preferences),
  checkpoints: array(checkpoint), drafts: array(draft), legacyImports: array(legacyImport),
};
export const collectionsV5 = { ...collections, preferences: array(preferencesV5), generations: array(generationV5) };
export const datasetV5 = object({ schemaVersion: oneOf(5), ...collectionsV5 });
export const collectionsV4 = { ...collectionsV5, generations: array(generationV4) };
export const datasetV4 = object({ schemaVersion: oneOf(4), ...collectionsV4 });
export const collectionsV3 = { ...collectionsV4, messages: array(messageV3), drafts: array(draftV3) };
export const datasetV3 = object({ schemaVersion: oneOf(3), ...collectionsV3 });
export const collectionsV2 = { ...collectionsV3, worlds: array(worldV2), scenarios: array(scenarioV2), casts: array(scenarioCastV2), episodes: array(episodeV2), rooms: array(roomV2) };
export const datasetV2 = object({ schemaVersion: oneOf(2), ...collectionsV2 });
export const legacyCollections = { ...collectionsV2, characters: array(legacyCharacter), variants: array(legacyVariant), rooms: array(legacyRoom) };
export const legacyDataset = object({ schemaVersion: oneOf(1), ...legacyCollections });
export const dataset = object({ schemaVersion: oneOf(SCHEMA_VERSION), ...collections });
export type Dataset = Shape<typeof dataset>;
export type Collection = keyof typeof collections;

export function emptyDataset(): Dataset {
  return {
    schemaVersion: SCHEMA_VERSION, characters: [], variants: [], worlds: [], scenarios: [], casts: [],
    episodes: [], rooms: [], branches: [], messages: [], generations: [], memories: [], loreBooks: [],
    loreEntries: [], assets: [], preferences: [], checkpoints: [], drafts: [], legacyImports: [],
  };
}
