import { StorageConflict } from '../application/ports/storage.ts';
import type { SaveBatch, SavedDataset, StoragePort } from '../application/ports/storage.ts';
import { encode, replayChanges } from '../core/domain/changes.ts';
import { emptyDataset } from '../core/domain/dataset.ts';

export class MemoryStorage implements StoragePort {
  private journal: { operationId: string; payload: string }[] = [];

  async load(revision = this.journal.length): Promise<SavedDataset> {
    if (!Number.isSafeInteger(revision) || revision < 0 || revision > this.journal.length) {
      throw new Error('Revision unavailable');
    }
    return { revision, data: replayChanges(emptyDataset(),
      this.journal.slice(0, revision).map(row => JSON.parse(row.payload) as unknown)) };
  }

  async commit(batch: SaveBatch): Promise<number> {
    const payload = encode(batch.changes);
    const previous = this.journal.findIndex(row => row.operationId === batch.operationId);
    if (previous >= 0 && this.journal[previous]?.payload === payload && previous === batch.expectedRevision) {
      return previous + 1;
    }
    if (previous >= 0 || batch.expectedRevision !== this.journal.length) throw new StorageConflict();
    this.journal.push({ operationId: batch.operationId, payload });
    return this.journal.length;
  }
}
