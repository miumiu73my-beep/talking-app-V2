import { decodeBackup, exportBackup } from '../core/domain/backup.ts';
import type { Dataset } from '../core/domain/dataset.ts';
import type { Saves } from './saves.ts';

export class Recovery {
  private readonly saves: Saves;

  constructor(saves: Saves) { this.saves = saves; }

  async exportTextBackup(time: string): Promise<string> {
    return exportBackup(this.saves.snapshot(), time);
  }

  async preview(json: string) {
    const expectedRevision = this.saves.revision;
    const backup = await decodeBackup(json);
    return { expectedRevision, createdAt: backup.createdAt, rooms: backup.dataset.rooms.length,
      messages: backup.dataset.messages.length, candidates: backup.dataset.generations.length,
      drafts: backup.dataset.drafts.length, images: backup.images.length, omittedAssets: backup.omittedAssets,
      mode: backup.mode };
  }

  async restorePortable(json: string, expectedRevision: number, checkpointId: string, time: string): Promise<void> {
    const backup = await decodeBackup(json);
    if (backup.images.length > 0) throw new Error('Image file restoration is unavailable on this host');
    await this.saves.restore(backup.dataset, expectedRevision, checkpointId, time);
  }

  async checkpoint(id: string, time: string, label: string, reason: 'manual' | 'automatic' = 'manual'): Promise<void> {
    await this.saves.flush();
    const revision = this.saves.revision;
    this.saves.edit(data => data.checkpoints.push({ id, label, reason, revision, createdAt: time, updatedAt: time, deletedAt: null }));
    await this.saves.flush();
  }

  async previewRevision(revision: number): Promise<{ expectedRevision: number; rooms: number; candidates: number }> {
    const expectedRevision = this.saves.revision;
    const data = await this.saves.readRevision(revision);
    return { expectedRevision, rooms: data.rooms.length, candidates: data.generations.length };
  }

  async restoreRevision(revision: number, expectedRevision: number, checkpointId: string, time: string): Promise<void> {
    const data: Dataset = await this.saves.readRevision(revision);
    await this.saves.restore(data, expectedRevision, checkpointId, time);
  }
}
