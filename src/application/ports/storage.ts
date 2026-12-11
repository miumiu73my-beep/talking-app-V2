import type { Change } from '../../core/domain/changes.ts';
import type { Dataset } from '../../core/domain/dataset.ts';

export type SavedDataset = { revision: number; data: Dataset };
export type SaveBatch = { expectedRevision: number; operationId: string; changes: readonly Change[] };

export class StorageConflict extends Error {
  constructor() {
    super('Storage revision changed');
    this.name = 'StorageConflict';
  }
}

export interface StoragePort {
  load(revision?: number): Promise<SavedDataset>;
  // A retry with the same operation ID and payload acknowledges the same commit.
  commit(batch: SaveBatch): Promise<number>;
}
