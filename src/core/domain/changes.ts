import { collections, SCHEMA_VERSION } from './dataset.ts';
import { id, isRecord, index } from './schema.ts';
import { upgradeRecord } from './upgrade.ts';
import { decodeDataset } from './validate.ts';
import type { Collection, Dataset } from './dataset.ts';

type Entity = Dataset[Collection][number];
export type Change = { collection: Collection; id: string; record: Entity | null };
export const collectionNames = Object.keys(collections) as Collection[];
export const encode = (value: unknown): string => JSON.stringify(value);

export function changesBetween(before: Dataset, after: Dataset): Change[] {
  const changes: Change[] = [];
  for (const collection of collectionNames) {
    if (before[collection] === after[collection]) continue;
    const previous = index<Entity>(before[collection]);
    for (const record of after[collection]) {
      const old = previous.get(record.id);
      if (!old || encode(old) !== encode(record)) changes.push({ collection, id: record.id, record });
      previous.delete(record.id);
    }
    for (const id of previous.keys()) changes.push({ collection, id, record: null });
  }
  return changes;
}

export function encodeJournal(changes: readonly Change[]): string {
  return encode({ schemaVersion: SCHEMA_VERSION, changes });
}

export class JournalReplay {
  private readonly tables: Map<Collection, Map<string, unknown>>;
  private readonly schemaVersion: Dataset['schemaVersion'];

  constructor(base: Dataset) {
    this.schemaVersion = base.schemaVersion;
    this.tables = new Map(collectionNames.map(key => [key, new Map(index<Entity>(base[key]))]));
  }

  apply(batch: unknown): void {
    const version = Array.isArray(batch) ? 1 : isRecord(batch) ? batch.schemaVersion : undefined;
    const changes = version === 1 ? batch : isRecord(batch) && (version === 2 || version === 3 || version === 4 || version === 5 || version === SCHEMA_VERSION) ? batch.changes : undefined;
    if (!Array.isArray(changes)) throw new Error('Malformed or unsupported storage batch');
    const seen = new Set<string>();
    for (const change of changes as unknown[]) {
      if (!isRecord(change) || typeof change.collection !== 'string' || !id(change.id)) {
        throw new Error('Malformed storage change');
      }
      const table = this.tables.get(change.collection as Collection);
      const key = change.collection + ':' + change.id;
      if (!table || seen.has(key)) throw new Error('Invalid or repeated storage change');
      seen.add(key);
      if (change.record === null) {
        if (!table.delete(change.id)) throw new Error('Storage change references missing record');
      } else {
        if (!isRecord(change.record) || change.record.id !== change.id) throw new Error('Storage record ID mismatch');
        const collection = change.collection as Collection;
        const record = version === 1 || version === 2 || version === 3 || version === 4 || version === 5 ? upgradeRecord(version, collection, change.record) : change.record;
        if (!collections[collection]([record])) throw new Error('Malformed storage record');
        table.set(change.id, record);
      }
    }
  }

  read(): Dataset {
    return decodeDataset({
      schemaVersion: this.schemaVersion,
      ...Object.fromEntries([...this.tables].map(([key, table]) => [key, [...table.values()]])),
    });
  }
}
