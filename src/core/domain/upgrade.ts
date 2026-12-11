import { legacyCharacter, legacyVariant } from './catalog.ts';
import { legacyRoom } from './conversation.ts';
import { legacyCollections, legacyDataset, SCHEMA_VERSION } from './dataset.ts';
import type { Collection, Dataset } from './dataset.ts';
import { blankAppearance, blankProfile, inheritAppearance, inheritProfile } from './profile.ts';

export function upgradeRecord(key: Collection, record: unknown): unknown {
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

export function upgradeDataset(value: unknown): unknown {
  if (!legacyDataset(value)) return value;
  const upgrade = <K extends 'characters' | 'variants' | 'rooms'>(key: K) =>
    value[key].map(record => upgradeRecord(key, record)) as Dataset[K];
  return { ...value, schemaVersion: SCHEMA_VERSION,
    characters: upgrade('characters'), variants: upgrade('variants'), rooms: upgrade('rooms') };
}
