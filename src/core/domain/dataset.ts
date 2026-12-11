import { metadata, asset, character, episode, loreBook, loreEntry, preferences, scenario, scenarioCast, variant, world } from './catalog.ts';
import { branch, chatRoom, checkpoint, draft, generation, memory, message } from './conversation.ts';
import { array, id, integer, nullable, object, oneOf, text } from './schema.ts';
import type { Shape } from './schema.ts';


export const SCHEMA_VERSION = 1;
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
