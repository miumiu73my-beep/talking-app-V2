import { collections } from './dataset.ts';
import { id, isRecord, index } from './schema.ts';
import { decodeDataset } from './validate.ts';
import type { Collection, Dataset } from './dataset.ts';

type Entity = Dataset[Collection][number];
export type Change = { collection: Collection; id: string; record: Entity | null };
export const collectionNames = Object.keys(collections) as Collection[];
export const encode = (value: unknown): string => JSON.stringify(value);

export function changesBetween(before: Dataset, after: Dataset): Change[] {
  const changes: Change[] = [];
  for (const collection of collectionNames) {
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

export function replayChanges(base: Dataset, batches: readonly unknown[]): Dataset {
  const tables = new Map(collectionNames.map(key => [key, new Map<string, unknown>(index<Entity>(base[key]))]));
  for (const batch of batches) {
    if (!Array.isArray(batch)) throw new Error('Malformed storage batch');
    const seen = new Set<string>();
    for (const entry of batch) {
      const change: unknown = entry;
      if (!isRecord(change) || typeof change.collection !== 'string' || !id(change.id)) {
        throw new Error('Malformed storage change');
      }
      const table = tables.get(change.collection as Collection);
      const key = change.collection + ':' + change.id;
      if (!table || seen.has(key)) throw new Error('Invalid or repeated storage change');
      seen.add(key);
      if (change.record === null) {
        if (!table.delete(change.id)) throw new Error('Storage change references missing record');
      } else {
        if (!isRecord(change.record) || change.record.id !== change.id) throw new Error('Storage record ID mismatch');
        table.set(change.id, change.record);
      }
    }
  }
  return decodeDataset({
    schemaVersion: base.schemaVersion,
    ...Object.fromEntries([...tables].map(([key, table]) => [key, [...table.values()]])),
  });
}
