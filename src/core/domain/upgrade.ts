import { legacyCharacter, legacyVariant, worldV2, scenarioV2, episodeV2, scenarioCastV2 } from './catalog.ts';
import { legacyRoom, roomV2 } from './conversation.ts';
import { legacyCollections, legacyDataset, collectionsV2, datasetV2, collectionsV3, datasetV3, collectionsV4, datasetV4, collectionsV5, datasetV5, SCHEMA_VERSION } from './dataset.ts';
import type { Collection } from './dataset.ts';
import { blankAppearance, blankProfile, inheritAppearance, inheritProfile } from './profile.ts';

import { defaultCast, defaultEpisode, defaultWorld, scenarioDefaults } from './scenario-settings.ts';

function upgradeV1(key: Collection, record: unknown): unknown {
  if (!legacyCollections[key]([record])) throw new Error('Malformed schema 1 storage record');
  if (key === 'characters' && legacyCharacter(record)) {
    return { ...record, profile: { ...blankProfile(), ...record.profile },
      appearance: blankAppearance(), tags: [], favorite: false };
  }
  if (key === 'variants' && legacyVariant(record)) {
    return { ...record, overrides: { ...inheritProfile(), ...record.overrides }, appearance: inheritAppearance() };
  }
  if (key === 'rooms' && legacyRoom(record)) {
    return { ...record, snapshot: { ...record.snapshot, cast: record.snapshot.cast.map(member => ({
      ...member, profile: { ...blankProfile(), ...member.profile }, appearance: blankAppearance(),
    })) } };
  }
  return record;
}

export function upgradeRecord(version: 1 | 2 | 3 | 4 | 5, key: Collection, value: unknown): unknown {
  if (version === 3 || version === 4 || version === 5) {
    if (!(version === 3 ? collectionsV3 : version === 4 ? collectionsV4 : collectionsV5)[key]([value])) throw new Error('Malformed storage record at schema ' + version);
    return value;
  }
  const record = version === 1 ? upgradeV1(key, value) : value;
  if (!collectionsV2[key]([record])) throw new Error('Malformed schema 2 storage record');
  if (key === 'worlds' && worldV2(record)) return { ...record, details: defaultWorld() };
  if (key === 'scenarios' && scenarioV2(record)) return { ...record, ...scenarioDefaults() };
  if (key === 'casts' && scenarioCastV2(record)) return { ...record, order: 0, notes: defaultCast() };
  if (key === 'episodes' && episodeV2(record)) return { ...record, order: 0, details: defaultEpisode() };
  if (key === 'rooms' && roomV2(record)) {
    const { story, roleplay, starting, display, loreIds } = scenarioDefaults();
    const { world, scenario, episode, cast } = record.snapshot;
    return { ...record, favorite: false, lastUsedAt: record.updatedAt, snapshot: {
      world: { ...world, details: defaultWorld() },
      scenario: { ...scenario, story, roleplay, starting, display, loreIds, coverId: null },
      episode: episode && { ...episode, details: defaultEpisode() },
      cast: cast.map(member => ({ ...member, notes: defaultCast() })),
    } };
  }
  return record;
}

export function upgradeDataset(value: unknown): unknown {
  if (!legacyDataset(value) && !datasetV2(value) && !datasetV3(value) && !datasetV4(value) && !datasetV5(value)) return value;
  return { schemaVersion: SCHEMA_VERSION, ...Object.fromEntries(
    (Object.keys(collectionsV2) as Collection[]).map(key =>
      [key, value[key].map(record => upgradeRecord(value.schemaVersion, key, record))]),
  ) };
}
