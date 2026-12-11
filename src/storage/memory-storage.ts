import { StorageConflict } from '../application/ports/storage.ts';
import type { SaveBatch, SavedDataset, StoragePort } from '../application/ports/storage.ts';
import { encodeJournal, JournalReplay } from '../core/domain/changes.ts';
import { emptyDataset } from '../core/domain/dataset.ts';

export class MemoryStorage implements StoragePort {
  private journal: { operationId: string; payload: string }[] = [];

  async load(revision = this.journal.length): Promise<SavedDataset> {
    if (!Number.isSafeInteger(revision) || revision < 0 || revision > this.journal.length) {
      throw new Error('Revision unavailable');
    }
    const replay = new JournalReplay(emptyDataset());
    for (const row of this.journal.slice(0, revision)) replay.apply(JSON.parse(row.payload) as unknown);
    return { revision, data: replay.read() };
  }

  async commit(batch: SaveBatch): Promise<number> {
    const payload = encodeJournal(batch.changes);
    const previous = this.journal.findIndex(row => row.operationId === batch.operationId);
    if (previous >= 0 && this.journal[previous]?.payload === payload && previous === batch.expectedRevision) {
      return previous + 1;
    }
    if (previous >= 0 || batch.expectedRevision !== this.journal.length) throw new StorageConflict();
    this.journal.push({ operationId: batch.operationId, payload });
    return this.journal.length;
  }
}
