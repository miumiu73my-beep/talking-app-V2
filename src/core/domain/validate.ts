import { isAssetFileName } from './catalog.ts';
import { collections, dataset } from './dataset.ts';
import { validateConversation } from './validate-conversation.ts';
import { index } from './schema.ts';
import type { Dataset } from './dataset.ts';

export class InvalidDataset extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'InvalidDataset';
  }
}

export function decodeDataset(value: unknown): Dataset {
  if (!dataset(value)) throw new InvalidDataset('Unsupported schema version or malformed dataset');
  const ids = new Set<string>();
  for (const key of Object.keys(collections) as (keyof typeof collections)[]) {
    for (const record of value[key]) {
      if (ids.has(record.id) || record.updatedAt < record.createdAt ||
          (record.deletedAt !== null && (record.deletedAt < record.createdAt || record.deletedAt > record.updatedAt))) {
        throw new InvalidDataset('Invalid ID or timestamps in ' + key);
      }
      ids.add(record.id);
    }
  }

  const check = (valid: unknown, detail: string): asserts valid => {
    if (!valid) throw new InvalidDataset(detail);
  };
  validateCatalog(value, check);
  validateConversation(value, check);
  return value;
}

export type Check = (valid: unknown, detail: string) => void;
function validateCatalog(data: Dataset, check: Check): void {
  const worlds = index(data.worlds);
  const characters = index(data.characters);
  const variants = index(data.variants);
  const scenarios = index(data.scenarios);
  const episodes = index(data.episodes);
  const books = index(data.loreBooks);
  const rooms = index(data.rooms);
  const images = new Set(data.assets.filter(asset => asset.roomId === null).map(asset => asset.id));
  const validateImages = (appearance: { iconId: string | null; imageIds: string[] | null }) => {
    const references = [...(appearance.imageIds ?? []), ...(appearance.iconId ? [appearance.iconId] : [])];
    check(references.every(id => images.has(id)), 'Invalid character image reference');
    const gallery = appearance.imageIds ?? [];
    check(new Set(gallery).size === gallery.length, 'Duplicate gallery image');
  };
  for (const character of data.characters) validateImages(character.appearance);
  for (const variant of data.variants) {
    validateImages(variant.appearance);
    check(worlds.has(variant.worldId) && characters.has(variant.characterId), 'Invalid variant reference');
  }
  const checkImage = (id: string | null) => check(id === null || images.has(id), 'Invalid scenario image reference');
  const checkLore = (ids: string[], worldId: string) => check(
    new Set(ids).size === ids.length && ids.every(id => books.get(id)?.worldId === worldId), 'Invalid lore book scope',
  );
  for (const world of data.worlds) checkLore(world.details.loreIds, world.id);
  for (const scenario of data.scenarios) {
    check(worlds.has(scenario.worldId), 'Unknown scenario world');
    checkLore(scenario.loreIds, scenario.worldId);
    checkImage(scenario.listing.coverId);
    checkImage(scenario.display.backgroundId);
    const opening = scenario.defaultEpisodeId === null ? undefined : episodes.get(scenario.defaultEpisodeId);
    check(scenario.defaultEpisodeId === null || (opening?.scenarioId === scenario.id && opening.deletedAt === null),
      'Invalid default episode');
  }
  for (const episode of data.episodes) {
    check(scenarios.has(episode.scenarioId), 'Unknown episode scenario');
    checkImage(episode.details.backgroundId);
    for (const segment of episode.details.segments) {
      check(segment.kind === 'narration' ? segment.speakerId === null :
        segment.speakerId !== null && characters.has(segment.speakerId), 'Invalid authored opening speaker');
    }
  }
  const castSlots = new Set<string>();
  for (const cast of data.casts) {
    const worldId = scenarios.get(cast.scenarioId)?.worldId;
    check(worldId && characters.has(cast.characterId), 'Invalid scenario cast');
    const slot = cast.scenarioId + ':' + cast.characterId;
    if (cast.deletedAt === null) {
      check(!castSlots.has(slot), 'Duplicate character in scenario cast');
      castSlots.add(slot);
    }
    const variant = cast.variantId === null ? undefined : variants.get(cast.variantId);
    check(cast.variantId === null || (variant?.worldId === worldId && variant?.characterId === cast.characterId),
      'Scenario cast variant belongs to a different AU or character');
  }
  for (const room of data.rooms) {
    const { world, scenario, episode, cast } = room.snapshot;
    check(scenarios.get(scenario.id)?.worldId === world.id, 'Room scenario belongs to a different AU');
    check(episode === null || episodes.get(episode.id)?.scenarioId === scenario.id, 'Room episode belongs to a different scenario');
    check(room.lastUsedAt >= room.createdAt && room.lastUsedAt <= room.updatedAt, 'Invalid room activity time');
    checkLore(world.details.loreIds, world.id);
    checkLore(scenario.loreIds, world.id);
    checkImage(scenario.coverId);
    checkImage(scenario.display.backgroundId);
    if (episode) {
      checkImage(episode.details.backgroundId);
      const castIds = new Set(cast.map(member => member.characterId));
      for (const segment of episode.details.segments) {
        check(segment.kind === 'narration' ? segment.speakerId === null :
          segment.speakerId !== null && castIds.has(segment.speakerId), 'Invalid snapshot opening speaker');
      }
    }
    check(new Set(cast.map(member => member.characterId)).size === cast.length, 'Duplicate character in room');
    for (const member of cast) {
      validateImages(member.appearance);
      const variant = member.variantId === null ? undefined : variants.get(member.variantId);
      check(characters.has(member.characterId), 'Unknown character in room');
      check(member.variantId === null || (variant?.worldId === world.id && variant.characterId === member.characterId),
        'Room variant belongs to a different AU or character');
    }
  }
  for (const book of data.loreBooks) check(worlds.has(book.worldId), 'Unknown lore book world');
  for (const entry of data.loreEntries) check(books.has(entry.loreBookId) && entry.keywords.length > 0, 'Invalid lore entry');
  const fingerprints = new Set<string>();
  for (const entry of data.legacyImports) {
    check(/^[a-f0-9]{64}$/.test(entry.fingerprint) && !fingerprints.has(entry.fingerprint), 'Invalid legacy fingerprint');
    fingerprints.add(entry.fingerprint);
    const sourceIds = new Set<string>();
    for (const branch of entry.branches) {
      check(rooms.has(branch.roomId) && !sourceIds.has(branch.sourceId), 'Invalid legacy branch reference');
      sourceIds.add(branch.sourceId);
    }
  }
  const files = new Set<string>();
  for (const asset of data.assets) {
    check(isAssetFileName(asset.fileName) && !files.has(asset.fileName), 'Invalid or duplicate asset file name');
    files.add(asset.fileName);
    check(asset.roomId === null || rooms.has(asset.roomId), 'Unknown asset room');
  }
  for (const preference of data.preferences) {
    const targets = new Set<string>();
    for (const options of preference.generation?.rooms ?? []) {
      check(rooms.has(options.roomId) && !targets.has(options.roomId), 'Invalid generation preference room');
      targets.add(options.roomId);
    }
  }
  check(data.preferences.filter(record => record.deletedAt === null).length <= 1, 'Multiple active preferences');
}
